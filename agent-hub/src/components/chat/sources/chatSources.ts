/**
 * The sources of a chat, as its source bar shows them: every file the person
 * attached, for the whole conversation, with what it is worth to the next
 * answer.
 *
 *   reading  just sent, the server has not said yet what it could read
 *   ready    Bee can use it
 *   partial  only part of it is used (too long, or only its pictures were seen)
 *   failed   it could not be read when it was attached
 *   lost     it was read, and its text is no longer there (the server says so per turn)
 *
 * Derived from the messages alone, so a reloaded chat shows the same bar:
 * the read state rides on the user message's attachments (`attachments_read`)
 * and the per-turn state on the answer (`chat_sources`), both stored.
 */
import type { ChatMessage, ChatSourceRecord } from '@/hooks/useChatEngine/types';

export type SourceStatus = 'reading' | 'ready' | 'partial' | 'failed' | 'lost';

export interface ChatSourceItem {
    /** The file name, lower-cased: one item per name. */
    key: string;
    name: string;
    status: SourceStatus;
    /** Pages read, when the server said so. */
    pages?: number;
    /** What the chip says in place of the state, where the source is not a file ("Project"). */
    word?: string;
    /** Our own file route: the original opens from the drawer. */
    url?: string;
    image?: boolean;
}

interface AttachmentLike {
    name?: unknown;
    type?: unknown;
    url?: unknown;
    read?: { state?: unknown; pages?: unknown } | null;
}

const READ_STATUS: Record<string, SourceStatus> = { read: 'ready', scan: 'ready', pictures: 'partial', unreadable: 'failed' };
const RECORD_STATUS: Record<ChatSourceRecord['state'], SourceStatus> = { ready: 'ready', partial: 'partial', unavailable: 'lost' };

function attachmentsOf(msg: ChatMessage): AttachmentLike[] {
    return Array.isArray(msg.attachments) ? msg.attachments.filter((a): a is AttachmentLike => !!a && typeof a === 'object') : [];
}

function itemOf(att: AttachmentLike, pendingRead: boolean): ChatSourceItem | null {
    if (typeof att.name !== 'string' || !att.name) return null;
    const image = typeof att.type === 'string' && att.type.startsWith('image/');
    const readState = att.read && typeof att.read.state === 'string' ? att.read.state : null;
    let status: SourceStatus = 'ready';
    if (readState && READ_STATUS[readState]) status = READ_STATUS[readState];
    else if (pendingRead && !image) status = 'reading';
    const item: ChatSourceItem = { key: att.name.toLowerCase(), name: att.name, status };
    if (typeof att.read?.pages === 'number') item.pages = att.read.pages;
    if (typeof att.url === 'string' && att.url.startsWith('/api/storage/file/')) item.url = att.url;
    if (image) item.image = true;
    return item;
}

/** Index of the last message the person sent. */
function lastUserIndex(messages: readonly ChatMessage[]): number {
    for (let i = messages.length - 1; i >= 0; i--) if (messages[i].role === 'user') return i;
    return -1;
}

/**
 * The chat's sources in the order they were first added. `busy`: a turn is
 * running, so the files of the last message the person sent are still being read.
 */
export function deriveChatSources(messages: readonly ChatMessage[], busy: boolean): ChatSourceItem[] {
    const byKey = new Map<string, ChatSourceItem>();
    const lastUser = lastUserIndex(messages);
    messages.forEach((msg, i) => {
        if (msg.role === 'user') {
            for (const att of attachmentsOf(msg)) {
                const item = itemOf(att, busy && i === lastUser);
                if (item) byKey.set(item.key, { ...byKey.get(item.key), ...item });
            }
            return;
        }
        for (const rec of Array.isArray(msg.chatSources) ? msg.chatSources : []) {
            const key = rec.name.toLowerCase();
            const known = byKey.get(key);
            // A file that could not be read at all stays "couldn't be read".
            if (known?.status === 'failed') continue;
            byKey.set(key, { ...(known ?? { key, name: rec.name }), status: RECORD_STATUS[rec.state] ?? 'ready' });
        }
    });
    return [...byKey.values()];
}

/**
 * Where a file stopped being usable: per answer, the names that answer was the
 * first to report as no longer available. Adding the file again resets it, so
 * a second loss is reported again where it happens.
 */
export function lostSourceNotices(messages: readonly ChatMessage[]): Map<string, string[]> {
    const notices = new Map<string, string[]>();
    const lost = new Set<string>();
    for (const msg of messages) {
        if (msg.role === 'user') {
            for (const att of attachmentsOf(msg)) if (typeof att.name === 'string') lost.delete(att.name.toLowerCase());
            continue;
        }
        const fresh: string[] = [];
        for (const rec of Array.isArray(msg.chatSources) ? msg.chatSources : []) {
            const key = rec.name.toLowerCase();
            if (rec.state !== 'unavailable' || lost.has(key)) continue;
            lost.add(key);
            fresh.push(rec.name);
        }
        if (fresh.length > 0) notices.set(msg.id, fresh);
    }
    return notices;
}

/** How many sources are still being read: the busy line says "Reading 2 files". */
export function readingCount(sources: readonly ChatSourceItem[]): number {
    return sources.filter(s => s.status === 'reading').length;
}
