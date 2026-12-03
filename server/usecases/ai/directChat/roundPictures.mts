/**
 * Page pictures of one tool round (view_file_pages) and where they go on the prompt. A picture handed
 * over with the file it shows (`meta.file`) waits in the round's tray; any other picture goes the way the
 * context's own onViewImage puts it.
 *
 *   createPictureTray()                         one per tool round
 *   trayed(ctx, tray, callId)                   the tool context with its onViewImage routed into the tray
 *   placeRoundPictures(messages, tray, opts)    after the round's results are on the prompt and what changed
 *                                               files made stale is collapsed:
 *       - a picture of a file that this round then stored again (another version, or the same number with
 *         new bytes) is dropped: it shows what is no longer there;
 *       - `inResult` (a model that takes pictures inside a tool result): each picture goes into the content of
 *         the result of the call that made it, right after its text, so the model reads it as that tool's answer;
 *       - else on the latest user message, as before.
 *     Each picture follows its label ("[view_file_pages: Deck.pptx page 2 (version 3)]"), which is what
 *     ../../../core/documents/pagePictures/promptPictures.mts collapses after a later change of that file.
 *     Slots get new objects; stored rows are never changed.
 */
import type { ImagePart } from '../../../core/documents/chatFiles.mts';
import { storedVersionOf } from '../../../core/documents/chatFilesPrompt.mts';

/** What a picture shows, when it is a page of a file. */
export interface PictureMeta { file?: { name: string; storageKey: string } }

type ViewImage = (part: ImagePart, label: string, meta?: PictureMeta) => void;

interface TrayPicture { callId: string; part: ImagePart; label: string; file: { name: string; storageKey: string } }

export interface PictureTray { readonly items: TrayPicture[] }

export const createPictureTray = (): PictureTray => ({ items: [] });

/** The context with its page pictures caught for this round; other pictures, and a context that shows none, as they were. */
export function trayed<T extends { onViewImage?: ViewImage | null }>(ctx: T, tray: PictureTray, callId: unknown): T {
    const own = ctx.onViewImage;
    if (typeof own !== 'function' || typeof callId !== 'string') return ctx;
    const onViewImage: ViewImage = (part, label, meta) => {
        if (meta?.file) tray.items.push({ callId, part, label, file: meta.file });
        else own(part, label, meta);
    };
    return { ...ctx, onViewImage };
}

interface Msg { role?: unknown; content?: unknown; tool_call_id?: unknown }
type RoundResult = { _toolName?: unknown; _toolResult?: unknown };

/** The storage keys this round stored, per file name (lower case). */
function storedThisRound(results: readonly RoundResult[]): Map<string, Set<string>> {
    const out = new Map<string, Set<string>>();
    for (const r of results) {
        const v = storedVersionOf(r);
        if (!v) continue;
        const keys = out.get(v.name.toLowerCase()) ?? new Set<string>();
        if (v.storageKey) keys.add(v.storageKey);
        out.set(v.name.toLowerCase(), keys);
    }
    return out;
}

/** Whether a picture still shows the newest bytes of its file after this round. */
function current(p: TrayPicture, stored: Map<string, Set<string>>): boolean {
    const keys = stored.get(p.file.name.toLowerCase());
    return !keys || keys.has(p.file.storageKey);
}

const textPart = (text: string) => ({ type: 'text', text });

function intoResult(messages: unknown[], p: TrayPicture): boolean {
    for (let i = messages.length - 1; i >= 0; i -= 1) {
        const msg = messages[i] as Msg | null;
        if (!msg || msg.role !== 'tool' || msg.tool_call_id !== p.callId) continue;
        const content = Array.isArray(msg.content) ? [...msg.content]
            : [textPart(typeof msg.content === 'string' ? msg.content : JSON.stringify(msg.content ?? ''))];
        content.push(textPart(`[view_file_pages: ${p.label}]`), p.part);
        messages[i] = { ...msg, content };
        return true;
    }
    return false;
}

function ontoUserMessage(messages: unknown[], p: TrayPicture): boolean {
    for (let i = messages.length - 1; i >= 0; i -= 1) {
        const msg = messages[i] as Msg | null;
        if (!msg || msg.role !== 'user') continue;
        const content = Array.isArray(msg.content) ? [...msg.content]
            : typeof msg.content === 'string' && msg.content ? [textPart(msg.content)] : [];
        content.push(textPart(`[view_file_pages: ${p.label}]`), p.part);
        messages[i] = { ...msg, content };
        return true;
    }
    return false;
}

/** A line after the result of a call whose pictures were dropped, so it does not read as a look that happened. */
function noteDropped(messages: unknown[], callId: string, name: string): void {
    const note = `[The pictures of ${name} from this call are gone: the file was stored again in the same round. Call view_file_pages again to see it.]`;
    for (let i = messages.length - 1; i >= 0; i -= 1) {
        const msg = messages[i] as Msg | null;
        if (!msg || msg.role !== 'tool' || msg.tool_call_id !== callId) continue;
        const content = Array.isArray(msg.content) ? [...msg.content, textPart(note)] : `${typeof msg.content === 'string' ? msg.content : ''}\n${note}`;
        messages[i] = { ...msg, content };
        return;
    }
}

/** Put this round's page pictures on the prompt; how many went on. */
export function placeRoundPictures(messages: unknown[], tray: PictureTray, opts: { inResult: boolean; results: readonly RoundResult[] }): number {
    const stored = storedThisRound(opts.results);
    const dropped = new Set<string>();
    let placed = 0;
    for (const p of tray.items) {
        if (!current(p, stored)) {
            if (!dropped.has(p.callId)) noteDropped(messages, p.callId, p.file.name);
            dropped.add(p.callId);
            continue;
        }
        if (opts.inResult ? intoResult(messages, p) : ontoUserMessage(messages, p)) placed += 1;
    }
    tray.items.length = 0;
    return placed;
}
