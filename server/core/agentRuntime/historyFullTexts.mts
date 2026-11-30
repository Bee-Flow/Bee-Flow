/**
 * Which earlier files a turn replays in full, for a model without the file
 * tools (one that has them reads earlier files on demand: core/documents/
 * chatFiles.mts). Newest file first, while they fit the history budget, and
 * only keys this person may read. Split out of ./historyHydrator.js.
 */

import { createRequire } from 'node:module';
import { envInt } from '../../utils/envNumber.mts';
import { mayReadKey } from '../documents/chatFiles.mts';

const nodeRequire = createRequire(import.meta.url);
const log = nodeRequire('../../telemetry/log') as { warn: (...parts: unknown[]) => void, nameForLog: (name: unknown) => string };
const { isPersistedSidecar } = nodeRequire('../conversation/historyMerge') as { isPersistedSidecar: (att: unknown) => boolean };

type Loader = (key: string) => Promise<string | null>;

interface AttachmentLike {
    name?: unknown;
    type?: unknown;
    extractionKey?: unknown;
}

interface MessageLike {
    attachments?: unknown;
}

// How many characters of full file text a turn's history may carry, newest
// file first. Files beyond it replay their start and end. 0 = no limit. Only
// for a model without tools: one that has them reads earlier files on demand.
export const HISTORY_FILE_CHARS = envInt('CHAT_FILE_HISTORY_CHARS', 160_000, { min: 0 });

const isImageAttachment = (att: AttachmentLike) => typeof att.type === 'string' && att.type.startsWith('image/');

/** The history's attachments, newest first. */
function newestAttachmentsFirst(messages: unknown[], end: number): AttachmentLike[] {
    const out: AttachmentLike[] = [];
    for (let i = end - 1; i >= 0; i--) {
        const msg = messages[i] as MessageLike | null | undefined;
        const atts = Array.isArray(msg?.attachments) ? msg.attachments as unknown[] : [];
        for (let j = atts.length - 1; j >= 0; j--) {
            const att = atts[j];
            if (att && typeof att === 'object') out.push(att as AttachmentLike);
        }
    }
    return out;
}

/**
 * The stored full text of a file, or null (never an image, never a key this
 * person may not read, never a throw).
 */
async function loadReadableText(att: AttachmentLike, userId: string | null, load: Loader): Promise<string | null> {
    if (isImageAttachment(att) || !mayReadKey(att.extractionKey, userId, isPersistedSidecar(att))) return null;
    try {
        return await load(att.extractionKey as string);
    } catch (e) {
        log.warn(`[HistoryHydrator] Full text of ${log.nameForLog(att.name)} not loaded: ${(e as Error).message}`);
        return null;
    }
}

/**
 * The full texts this turn replays: newest file first, while they fit the
 * history budget. Only keys this person may read (the hydrator's maySignKey
 * rule). `messages[0..end)` are history.
 */
export async function planFullTexts(messages: unknown[], end: number, userId: string | null, opts: { budget?: number, load?: Loader } = {}): Promise<Map<unknown, string>> {
    const plan = new Map<unknown, string>();
    const budget = opts.budget ?? HISTORY_FILE_CHARS;
    let remaining = budget === 0 ? Infinity : budget;
    const load = opts.load || (nodeRequire('../documents/extractedTextStore') as { loadExtractedTextCached: Loader }).loadExtractedTextCached;
    for (const att of newestAttachmentsFirst(messages, end)) {
        if (remaining <= 0) break;
        const text = await loadReadableText(att, userId, load);
        if (typeof text === 'string' && text && text.length <= remaining) {
            plan.set(att, text);
            remaining -= text.length;
        }
    }
    return plan;
}
