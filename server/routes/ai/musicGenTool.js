// @typecheck strict
/**
 * Music Generation Tool — Lyria RealTime via Google GenAI
 * 
 * Follows the same pattern as imageGenTool.js.
 * Generates instrumental music via WebSocket streaming, saves as WAV.
 */

const fs = require('fs');
const path = require('path');
const configStore = require('../../stores/configStore');
const { googleAdapter } = require('../../core/providers');
const log = require('../../telemetry/log');
const { mediaUsageFields } = require('../../core/tools/mediaUsage');

const MUSIC_GEN_TOOLS = [
    {
        type: 'function',
        function: {
            name: 'generate_music',
            description: 'Generate instrumental AI music based on a text prompt. Use this when the user asks you to create, generate, compose, or make music, a beat, a track, a melody, or background music. The generated audio is played inline in the chat.',
            parameters: {
                type: 'object',
                properties: {
                    prompt: {
                        type: 'string',
                        description: 'A detailed description of the music to generate. Include genre, instruments, tempo, mood, and style. Example: "lofi hiphop with soft piano and vinyl crackle, relaxed chill vibes"'
                    },
                    bpm: {
                        type: 'number',
                        description: 'Beats per minute (tempo). Default: 90. Range: 60-180.'
                    },
                    duration_seconds: {
                        type: 'number',
                        description: 'Duration of the music in seconds. Default: 10. Range: 5-30.'
                    }
                },
                required: ['prompt']
            }
        }
    }
];

/**
 * @param {string} name
 */
function isMusicGenTool(name) {
    return name === 'generate_music';
}

/**
 * @param {{ prompt: string, bpm?: number, duration_seconds?: number }} args
 * @param {(arg0: string, arg1: { data: string; mimeType: string; }) => void} send
 * @param {import('express').Request} req
 * @param {{ lyria?: { bpm?: number, durationSeconds?: number, density?: number, brightness?: number, guidance?: number, mode?: string, muteBass?: boolean, muteDrums?: boolean } } | null} nanoBananaSettings
 * @param {import('../../core/tools/mediaUsage').MediaCaller | null} [caller] the dispatch context: who and which agent/conversation
 */
async function executeMusicGenTool(args, send, req, nanoBananaSettings, caller = null) {
    const googleApiKey = await configStore.getSecret('google_api_key');
    if (!googleApiKey) {
        return { error: 'Google API key not configured. Add it in Admin → AI configuration → Providers.' };
    }

    // Merge: LLM tool args override Nano Banana defaults
    const lyria = nanoBananaSettings?.lyria || {};
    const prompt = args.prompt;
    const bpm = Math.min(200, Math.max(60, args.bpm || lyria.bpm || 90));
    const durationSeconds = Math.min(30, Math.max(5, args.duration_seconds || lyria.durationSeconds || 10));

    log.info(`[MusicGen Tool] Generating: "${log.textForLog(prompt)}" (${bpm} BPM, ${durationSeconds}s)`);

    const result = await googleAdapter.generateMusic(googleApiKey, prompt, {
        bpm,
        durationSeconds,
        density: lyria.density,
        brightness: lyria.brightness,
        guidance: lyria.guidance,
        musicGenerationMode: lyria.mode,
        muteBass: lyria.muteBass,
        muteDrums: lyria.muteDrums,
    });

    if (!result.audioBase64) {
        return { error: 'No music was generated. Try a different prompt.' };
    }

    // Send audio via SSE so it shows inline
    send('audio', { data: result.audioBase64, mimeType: result.mimeType });

    // Save audio to RustFS (or local disk as fallback)
    /** @type {string | null} */
    let audioUrl = null;
    try {
        const crypto = require('crypto');
        const storageStore = require('../../stores/storageStore');
        const filename = `music_${Date.now()}_${crypto.randomBytes(4).toString('hex')}.wav`;

        if (storageStore.isAvailable()) {
            const userId = req?.session?.user?.id || 'anonymous';
            const key = storageStore.buildKey(userId, 'audio', filename);
            await storageStore.uploadFile(key, Buffer.from(result.audioBase64, 'base64'), result.mimeType || 'audio/wav');
            audioUrl = storageStore.buildProxyUrl(key);
            log.info(`[MusicGen Tool] Saved to RustFS: ${key}`);
        } else {
            // Fallback: local disk
            const genDir = path.join(__dirname, '..', '..', 'data', 'uploads', 'generated');
            await fs.promises.mkdir(genDir, { recursive: true });
            await fs.promises.writeFile(path.join(genDir, filename), Buffer.from(result.audioBase64, 'base64'));
            const protocol = req?.protocol || 'http';
            const host = req?.get?.('host') || `localhost:${process.env.SERVER_PORT || 3001}`;
            audioUrl = `${protocol}://${host}/uploads/generated/${filename}`;
            log.info(`[MusicGen Tool] Saved to disk: ${audioUrl}`);
        }
    } catch (e) {
        log.warn('[MusicGen Tool] Failed to save audio to disk:', /** @type {Error} */ (e).message);
    }

    await logMusicUsage(req, caller, prompt);

    return {
        success: true,
        message: `Music generated and already playing inline for the user. Do NOT try to embed audio or provide a download link. Just describe what was created or ask if they want changes.`,
        prompt,
        bpm,
        durationSeconds,
        audioUrl: audioUrl || null,
    };
}

/**
 * The ledger row of one generation, billed to the caller (core/tools/mediaUsage.js).
 * Never throws: a failed write is logged.
 * @param {{ session?: { user?: { id?: unknown, organizationId?: unknown } } } | null | undefined} req
 * @param {import('../../core/tools/mediaUsage').MediaCaller | null | undefined} caller
 * @param {string} prompt
 * @param {{ logUsage: (entry: object) => Promise<unknown> }} [sink] the ledger sink (default: the usage store)
 */
async function logMusicUsage(req, caller, prompt, sink) {
    try {
        const usageStore = sink || require('../../stores/usageStore');
        await usageStore.logUsage({
            ...mediaUsageFields(req, caller),
            model: 'lyria-realtime-exp',
            prompt_tokens: prompt.length,
            completion_tokens: 0,
            total_tokens: prompt.length,
            source: 'music_generation',
        });
    } catch (e) {
        log.warn('[MusicGen Tool] Failed to log usage:', /** @type {Error} */ (e).message);
    }
}

module.exports = { MUSIC_GEN_TOOLS, isMusicGenTool, executeMusicGenTool, logMusicUsage };
