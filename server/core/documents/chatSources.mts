/**
 * What the files of a chat are worth to the next answer: the source bar and
 * the "Based on" line of the chat say this to the person.
 *
 * Per file attached earlier in the conversation (images left out, they are
 * replayed as pictures):
 *   ready        the whole text is there (inline, or stored and readable with read_attachment)
 *   partial      only the start and the end were kept: a long file
 *   unavailable  the file was read when it was attached, and its text is gone now
 *
 * A file that never had text (it could not be read, or it is older than the
 * read states) is left out: nothing truthful can be said about it, and calling
 * it unusable now would be wrong for a file that never could be read.
 *
 * Names and states only: this goes to the person's own screen and onto their
 * own stored answer, never anywhere else.
 */

import { createRequire } from 'node:module';
import { mayReadKey } from './chatFiles.mts';

const nodeRequire = createRequire(import.meta.url);
const { isPersistedSidecar } = nodeRequire('../conversation/historyMerge') as { isPersistedSidecar: (att: unknown) => boolean };

/** The marker the tiered store leaves where the middle of a long text was cut out (extractedTextStore.js). */
const MIDDLE_LEFT_OUT = '[…middle of ';
/** Read states (attachmentFormats.js) that mean the file had text when it was attached. */
const HAD_TEXT = new Set(['read', 'scan']);
/** Files listed at most: the source bar is a row of chips, not an archive. */
const MAX_SOURCES = 50;

export type ChatSourceState = 'ready' | 'partial' | 'unavailable';

export interface ChatSource {
    name: string;
    state: ChatSourceState;
}

interface SidecarLike {
    name?: unknown;
    type?: unknown;
    extractionKey?: unknown;
    extractedText?: unknown;
    read?: { state?: unknown } | null;
}

/** One sidecar's state, or null when nothing can be said about it. */
function stateOf(att: SidecarLike, userId: string | null | undefined, trusted: boolean): ChatSourceState | null {
    if (mayReadKey(att.extractionKey, userId, trusted || isPersistedSidecar(att))) return 'ready';
    const text = typeof att.extractedText === 'string' ? att.extractedText : '';
    if (text) return text.includes(MIDDLE_LEFT_OUT) ? 'partial' : 'ready';
    const read = att.read && typeof att.read === 'object' ? att.read.state : null;
    return typeof read === 'string' && HAD_TEXT.has(read) ? 'unavailable' : null;
}

/** The named, non-image attachments of one message. */
function filesOf(msg: unknown): Array<SidecarLike & { name: string }> {
    const atts = msg && typeof msg === 'object' && Array.isArray((msg as { attachments?: unknown }).attachments)
        ? (msg as { attachments: unknown[] }).attachments
        : [];
    return atts.filter((raw): raw is SidecarLike & { name: string } => {
        if (!raw || typeof raw !== 'object') return false;
        const att = raw as SidecarLike;
        if (typeof att.name !== 'string' || !att.name) return false;
        return !(typeof att.type === 'string' && att.type.startsWith('image/'));
    });
}

/**
 * The files of a conversation and what each is worth now, oldest first. A name
 * attached twice is listed once, with the state of its latest copy.
 */
export function describeChatSources(messages: unknown, userId: string | null | undefined, { trusted = false }: { trusted?: boolean } = {}): ChatSource[] {
    const byName = new Map<string, ChatSource>();
    for (const msg of Array.isArray(messages) ? messages : []) {
        for (const att of filesOf(msg)) {
            const state = stateOf(att, userId, trusted);
            if (!state) continue;
            const key = att.name.toLowerCase();
            byName.delete(key);
            byName.set(key, { name: att.name, state });
        }
    }
    return [...byName.values()].slice(-MAX_SOURCES);
}

interface ReadFileLike {
    name?: unknown;
    type?: unknown;
    read?: { state?: unknown } | null;
}

/**
 * The names an answer is based on: the earlier files that are still usable,
 * and the files of this very turn that could be read. Each name once.
 */
export function basedOnNames(history: ChatSource[] | null | undefined, turnFiles: unknown): string[] {
    const names: string[] = [];
    const seen = new Set<string>();
    const add = (name: string) => {
        const key = name.toLowerCase();
        if (seen.has(key)) return;
        seen.add(key);
        names.push(name);
    };
    for (const s of Array.isArray(history) ? history : []) {
        if (s.state !== 'unavailable') add(s.name);
    }
    for (const raw of Array.isArray(turnFiles) ? turnFiles : []) {
        if (!raw || typeof raw !== 'object') continue;
        const f = raw as ReadFileLike;
        if (typeof f.name !== 'string' || !f.name) continue;
        if (typeof f.type === 'string' && f.type.startsWith('image/')) continue;
        const read = f.read && typeof f.read === 'object' ? f.read.state : null;
        if (read === 'unreadable') continue;
        add(f.name);
    }
    return names.slice(0, MAX_SOURCES);
}
