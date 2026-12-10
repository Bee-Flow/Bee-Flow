// @typecheck
/**
 * ElevenLabs Tools — Music (with vocals), TTS, and Sound Effects
 *
 * Follows the same pattern as musicGenTool.js.
 * Three tools: elevenlabs_music, elevenlabs_tts, elevenlabs_sfx
 */

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const configStore = require('../../stores/configStore');
const elevenlabsProvider = require('../providers/elevenlabs');
const log = require('../../telemetry/log');
const { mediaUsageFields } = require('./mediaUsage');
const { bestEffort } = require('../../utils/bestEffort');

// ─── Tool Definitions ──────────────────────────────────────────
const ELEVENLABS_TOOLS = [
    {
        type: 'function',
        function: {
            name: 'elevenlabs_music',
            description: 'Generate AI music or songs using ElevenLabs. Use this when the user asks you to create, generate, compose, or make music, a beat, a track, a melody, background music, or a song (with or without vocals). Also generate an album cover image using generate_image in parallel. The generated audio plays inline in the chat.',
            parameters: {
                type: 'object',
                properties: {
                    prompt: {
                        type: 'string',
                        description: 'Detailed description of the song. Include genre, mood, style, lyrical theme. Example: "A 90s eurodance track about AI assistants with catchy chorus"'
                    },
                    duration_seconds: {
                        type: 'number',
                        description: 'Duration in seconds. Default: 30. Range: 3-600.'
                    },
                    instrumental: {
                        type: 'boolean',
                        description: 'If true, generate instrumental only (no vocals). Default: false.'
                    },
                    model: {
                        type: 'string',
                        description: 'Music model. Options: "music_v1" (default), "music_v2" (higher quality).'
                    }
                },
                required: ['prompt']
            }
        }
    },
    {
        type: 'function',
        function: {
            name: 'elevenlabs_tts',
            description: 'Convert text to spoken audio using ElevenLabs AI voices. Use this when the user wants text read aloud, spoken, narrated, or converted to speech. The audio plays inline.',
            parameters: {
                type: 'object',
                properties: {
                    text: {
                        type: 'string',
                        description: 'The text to convert to speech.'
                    },
                    voice_id: {
                        type: 'string',
                        description: 'Optional ElevenLabs voice ID. Defaults to "George" if not specified.'
                    },
                    model: {
                        type: 'string',
                        description: 'Model ID. Options: "eleven_flash_v2_5" (fast, low latency), "eleven_v3" (highest quality), "eleven_multilingual_v2" (29 languages). Default: eleven_flash_v2_5.'
                    },
                    voice_settings: {
                        type: 'object',
                        description: 'Optional fine-tuning of the delivery.',
                        properties: {
                            speed: { type: 'number', description: 'Speaking rate, 0.7 (slow) to 1.2 (fast). 1.0 = normal.' },
                            stability: { type: 'number', description: '0–1. Lower = more expressive/variable, higher = more consistent.' },
                            similarity_boost: { type: 'number', description: '0–1. How closely to match the original voice.' },
                            style: { type: 'number', description: '0–1. Style exaggeration.' },
                            use_speaker_boost: { type: 'boolean', description: 'Boost similarity to the speaker.' }
                        }
                    }
                },
                required: ['text']
            }
        }
    },
    {
        type: 'function',
        function: {
            name: 'elevenlabs_sfx',
            description: 'Generate a custom AI sound effect from a text description using ElevenLabs. Use for ambient sounds, foley, UI sounds, cinematic effects, etc. The audio plays inline.',
            parameters: {
                type: 'object',
                properties: {
                    prompt: {
                        type: 'string',
                        description: 'Description of the sound effect. Example: "Thunder rumbling with light rain on a tin roof"'
                    },
                    duration_seconds: {
                        type: 'number',
                        description: 'Duration in seconds. Default: 5. Range: 0.5-30.'
                    }
                },
                required: ['prompt']
            }
        }
    }
];

// ─── Helpers ────────────────────────────────────────────────────

/**
 * @param {string} name
 */
function isElevenLabsTool(name) {
    return name === 'elevenlabs_music' || name === 'elevenlabs_tts' || name === 'elevenlabs_sfx';
}

/**
 * Normalize a voice-settings object to the camelCase shape the SDK expects,
 * accepting either snake_case (LLM/agent) or camelCase (UI) input. Returns
 * undefined when nothing usable is present.
 */
function normalizeVoiceSettings(vs) {
    if (!vs || typeof vs !== 'object') return undefined;
    const out = {};
    if (vs.speed != null) out.speed = vs.speed;
    if (vs.stability != null) out.stability = vs.stability;
    const sim = vs.similarityBoost ?? vs.similarity_boost;
    if (sim != null) out.similarityBoost = sim;
    if (vs.style != null) out.style = vs.style;
    const spk = vs.useSpeakerBoost ?? vs.use_speaker_boost;
    if (spk != null) out.useSpeakerBoost = spk;
    return Object.keys(out).length ? out : undefined;
}

/**
 * @param {Buffer<ArrayBuffer>} buffer
 * @param {string} ext
 */
async function _saveAudioLocal(buffer, ext, prefix) {
    const genDir = path.join(__dirname, '..', '..', 'data', 'uploads', 'generated');
    await fs.promises.mkdir(genDir, { recursive: true });
    const filename = `${prefix}_${Date.now()}_${crypto.randomBytes(4).toString('hex')}.${ext}`;
    const filePath = path.join(genDir, filename);
    await fs.promises.writeFile(filePath, buffer);
    return { filePath, filename };
}

/**
 * @param {Buffer<ArrayBuffer>} buffer
 * @param {string} ext
 * @param {string} mimeType
 * @param {string} userId
 */
async function _saveAudioToStorage(buffer, ext, prefix, mimeType, userId) {
    const storageStore = require('../../stores/storageStore');
    const filename = `${prefix}_${Date.now()}_${crypto.randomBytes(4).toString('hex')}.${ext}`;

    if (storageStore.isAvailable()) {
        const key = storageStore.buildKey(userId || 'anonymous', 'audio', filename);
        await require('../../stores/storage/ownerUpload.mts').uploadForOwner(storageStore, userId, { key, buffer, contentType: mimeType });
        const url = storageStore.buildProxyUrl(key);
        log.info(`[ElevenLabs Tool] Saved to RustFS: ${key}`);
        return url;
    } else {
        const { filename: savedFilename } = await _saveAudioLocal(buffer, ext, prefix);
        const url = `/uploads/generated/${savedFilename}`;
        log.info(`[ElevenLabs Tool] Saved to disk: ${url}`);
        return url;
    }
}

/**
 * @param {string} source
 * @param {string} model
 * @param {ReturnType<typeof mediaUsageFields>} who
 */
function _logUsage(source, model, promptLen, who) {
    try {
        const usageStore = require('../../stores/usageStore');
        // logUsage is async: a rejection (database down) is not caught by the
        // try around the call and would surface as an unhandled rejection.
        Promise.resolve(usageStore.logUsage({
            ...who,
            model,
            prompt_tokens: promptLen,
            completion_tokens: 0,
            total_tokens: promptLen,
            source,
        })).catch((e) => bestEffort('core/tools/elevenLabsTools:_logUsage#2', e));
    } catch (e) { bestEffort('core/tools/elevenLabsTools:_logUsage', e); /* ignore */ }
}

// ─── Executor ───────────────────────────────────────────────────

/**
 * The tool dispatcher's entry point.
 * @param {import('express').Request} req
 */
function executeElevenLabsTool(toolName, toolArgs, send, req, nanoBananaSettings) {
    return runElevenLabsTool({ toolName, toolArgs, send, req, nanoBananaSettings });
}

/**
 * Run one ElevenLabs tool. `caller` is the dispatch context (who, which
 * agent and conversation) the usage row is billed to; without it the
 * signed-in session on `req` is.
 * @param {{ toolName: string, toolArgs: any, send: any, req: import('express').Request,
 *   nanoBananaSettings: any, caller?: import('./mediaUsage').MediaCaller | null }} call
 */
async function runElevenLabsTool({ toolName, toolArgs, send, req, nanoBananaSettings, caller = null }) {
    const apiKey = await configStore.getSecret('elevenlabs_api_key');
    if (!apiKey) {
        return { error: 'ElevenLabs API key not configured. Add it in Admin → AI configuration → Providers.' };
    }

    // Extract settings — LLM tool args override Nano Banana defaults
    const elSettings = nanoBananaSettings?.elevenlabs || {};
    const sfxSettings = nanoBananaSettings?.sfx || {};

    /** @type {{ audioBase64: string | null; mimeType: string; }} */
    let result;
    /** @type {string} */
    let source;
    /** @type {string} */
    let model;
    let promptText;

    try {
        if (toolName === 'elevenlabs_music') {
            promptText = toolArgs.prompt;
            source = 'elevenlabs_music';
            model = toolArgs.model || elSettings.musicModel || 'music_v1';

            log.info(`[ElevenLabs Tool] Music: ${String(promptText || '').length} chars (${model})`);
            result = await elevenlabsProvider.generateSong(apiKey, promptText, {
                duration_seconds: toolArgs.duration_seconds || elSettings.musicDuration || 30,
                instrumental: toolArgs.instrumental !== undefined ? toolArgs.instrumental : (elSettings.instrumental || false),
                model: toolArgs.model || elSettings.musicModel || undefined,
            });

        } else if (toolName === 'elevenlabs_tts') {
            promptText = toolArgs.text;
            source = 'elevenlabs_tts';
            model = toolArgs.model || elSettings.ttsModel || 'eleven_flash_v2_5';

            log.info(`[ElevenLabs Tool] TTS: ${String(promptText || '').length} chars (${model})`);
            result = await elevenlabsProvider.textToSpeech(apiKey, promptText, {
                voice_id: toolArgs.voice_id || elSettings.ttsVoice,
                model,
                voiceSettings: normalizeVoiceSettings(toolArgs.voice_settings),
            });

        } else if (toolName === 'elevenlabs_sfx') {
            promptText = toolArgs.prompt;
            source = 'elevenlabs_sfx';
            model = 'sound_effects_v2';

            log.info(`[ElevenLabs Tool] SFX: ${String(promptText || '').length} chars`);
            result = await elevenlabsProvider.generateSoundEffect(apiKey, promptText, {
                duration_seconds: toolArgs.duration_seconds || sfxSettings.duration || 5,
                prompt_influence: sfxSettings.promptInfluence,
            });

        } else {
            return { error: `Unknown ElevenLabs tool: ${toolName}` };
        }
    } catch (err) {
        log.error(`[ElevenLabs Tool] ${toolName} failed:`, /** @type {Error} */ (err).message);
        return { error: `ElevenLabs ${toolName} failed: ${/** @type {Error} */ (err).message}` };
    }

    if (!result?.audioBase64) {
        return { error: 'No audio was generated. Try a different prompt.' };
    }

    // Save audio to RustFS (or local disk as fallback) and get URL. An incognito chat stores nothing: the
    // sound goes to the browser as a data: address only (core/conversation/incognitoFile.mts).
    const incognito = caller?.incognito === true;
    /** @type {string | null} */
    let audioUrl = null;
    try {
        const buf = Buffer.from(result.audioBase64, 'base64');
        const prefix = toolName.replace('elevenlabs_', '');
        const userId = req?.session?.user?.id;
        audioUrl = incognito
            ? require('../conversation/incognitoFile.mts').dataUrlOf(buf, result.mimeType || 'audio/mpeg')
            : await _saveAudioToStorage(buf, 'mp3', prefix, result.mimeType || 'audio/mpeg', userId);
    } catch (e) {
        log.warn('[ElevenLabs Tool] Failed to save audio:', /** @type {Error} */ (e).message);
    }

    // Send audio URL via SSE (not base64 — URL persists on refresh)
    if (send && audioUrl) {
        send('audio', { url: audioUrl, mimeType: result.mimeType || 'audio/mpeg', source: toolName });
    }

    // Log usage
    _logUsage(source, model, (promptText || '').length, mediaUsageFields(req, caller));

    const typeLabel = toolName === 'elevenlabs_music' ? 'Song' : toolName === 'elevenlabs_tts' ? 'Speech' : 'Sound effect';
    return {
        success: true,
        message: `${typeLabel} generated and already playing inline for the user. Do NOT embed audio or provide a download link. Just describe what was created or ask if they want changes.`,
        // Incognito: the address is the sound itself; the model never gets it, and nothing records it.
        audioUrl: incognito ? null : (audioUrl || null),
    };
}

module.exports = { ELEVENLABS_TOOLS, isElevenLabsTool, executeElevenLabsTool, runElevenLabsTool };
