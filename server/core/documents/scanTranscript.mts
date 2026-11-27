/**
 * A scanned PDF without a text layer, read once by the chat's own vision model.
 *
 * When no text recognition service gives text for a scan, the chat shows the
 * rendered pages to a vision model in the turn the file arrives. Pictures are
 * not kept with the conversation, so before this a later turn only heard that
 * pages "were rendered" and could not read the order number on them again.
 * Here the same model writes the text of the pages out once; the chat stores
 * that transcript like any other extracted text (after the Privacy Shield
 * scan), and later turns replay it.
 *
 * Bounded: one call, a time-out, and nothing is thrown. No transcript means
 * the caller keeps today's behaviour and says so truthfully.
 */

import { createRequire } from 'node:module';

const nodeRequire = createRequire(import.meta.url);

export interface ScanPage {
    mimeType: string;
    base64: string;
}

export interface VisionProvider {
    adapter: {
        chat(apiKey: string, apiUrl: string, modelId: string, messages: unknown[], options: Record<string, unknown>): Promise<{ content?: unknown, usage?: unknown }>;
    };
    apiKey: string;
    apiUrl: string;
    modelId: string;
}

export interface TranscribeInput {
    provider: VisionProvider | null | undefined;
    pages: ScanPage[];
    name: string;
    /** The ledger row: who, and under which source (shared/usageAreas.js). */
    usage: { source: string, userId?: string | null, orgId?: string | null, conversationId?: string | null };
    timeoutMs?: number;
    logUsage?: (entry: object) => Promise<unknown>;
}

const SYSTEM_PROMPT = [
    'You transcribe scanned document pages.',
    'Write out all text you can read on the pages, in reading order and in the original language.',
    'Copy numbers, dates, amounts, codes and names exactly. Keep tables as plain lines.',
    'Start every page with a line "--- page N ---".',
    'Do not summarise, translate or comment. Where a page has no readable text, write "(no readable text)".',
].join(' ');

const DEFAULT_TIMEOUT_MS = 90_000;

function withTimeout<T>(work: Promise<T>, ms: number): Promise<T | null> {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const timeout = new Promise<null>((resolve) => {
        timer = setTimeout(() => resolve(null), ms);
        if (typeof timer === 'object' && timer && 'unref' in timer) timer.unref();
    });
    return Promise.race([work, timeout]).finally(() => { if (timer) clearTimeout(timer); });
}

/** The transcript of the scanned pages, or null. Never throws. */
export async function transcribeScanPages({ provider, pages, name, usage, timeoutMs = DEFAULT_TIMEOUT_MS, logUsage }: TranscribeInput): Promise<string | null> {
    if (!provider?.adapter || !provider.modelId || !Array.isArray(pages) || pages.length === 0) return null;
    const log = nodeRequire('../../telemetry/log') as { warn: (...a: unknown[]) => void, info: (...a: unknown[]) => void, nameForLog: (n: unknown) => string };
    const messages = [
        { role: 'system', content: SYSTEM_PROMPT },
        {
            role: 'user',
            content: [
                { type: 'text', text: `Transcribe the ${pages.length} page${pages.length === 1 ? '' : 's'} of ${name}.` },
                ...pages.map(p => ({ type: 'image_url', image_url: { url: `data:${p.mimeType};base64,${p.base64}`, detail: 'high' } })),
            ],
        },
    ];
    const startedAt = Date.now();
    try {
        const result = await withTimeout(provider.adapter.chat(provider.apiKey, provider.apiUrl, provider.modelId, messages, {
            maxTokens: 8000, temperature: 0, budgetTokens: 0, reasoningEffort: 'none',
        }), timeoutMs);
        if (!result) {
            log.warn(`[ScanTranscript] ${log.nameForLog(name)}: no transcript within ${timeoutMs} ms`);
            return null;
        }
        const { logSurfaceUsage } = nodeRequire('../llm/surfaceUsage') as { logSurfaceUsage: (call: object, store?: object) => void };
        logSurfaceUsage({ ...usage, model: provider.modelId, usage: result.usage ?? null, startedAt }, logUsage ? { logUsage } : undefined);
        const text = typeof result.content === 'string' ? result.content.trim() : '';
        log.info(`[ScanTranscript] ${log.nameForLog(name)}: ${text.length} chars`);
        return text || null;
    } catch (err) {
        log.warn(`[ScanTranscript] ${log.nameForLog(name)}: ${(err as Error).message}`);
        return null;
    }
}
