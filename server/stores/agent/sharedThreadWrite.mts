/**
 * sharedThreadWrite.mts: writing messages into a chat shared into a project, agent chat and direct chat alike
 * (./agentConversations.js updateConversation, ./directConversations.js updateDirectConversation).
 *
 * Callers hand over the FULL conversation array, the shape the chat routes have always built. A shared thread cannot
 * take it wholesale: replaceMessages is a DELETE + re-INSERT of what the caller holds, and in a thread several people
 * post into that copy can be stale (Alice posted while Bob had the thread open: Bob's write would delete her message).
 * So the array is compared with what is stored and only its tail is appended. An array SHORTER than what is stored is
 * no stale read but an edit, a retry or a compaction truncating on purpose, and those rewrite.
 *
 * Who wrote each row (author_user_id; NULL is the thread's owner, as on every row from before shared threads) is set
 * here too. The storage proxy reads it (core/conversation/sharedThreadFiles.mts): a file under a member's own prefix
 * (a picture a web search kept for them, an image the AI made in their turn, their attachment) is shown to the others
 * when a row that member wrote names it. The rule:
 *
 *   - a row the thread already holds (the same id) keeps the author it was stored with, whatever the caller's copy
 *     of it says;
 *   - every other row (the rows of the turn being saved, a row rebuilt from the history a client sent) is the
 *     writer's (writerOf): the caller when they are not the owner, none when they are.
 *
 * The author never comes from a message object, which a client may have shaped: it is the person the store was called
 * for, the session user of the turn. A write without a caller (a background job) writes as the owner. Private
 * conversations keep the replace path and the rows as the caller passes them.
 */

import { createRequire } from 'node:module';

const nodeRequire = createRequire(import.meta.url);

/** A message as the stores pass it: only the id and the author fields are read here. */
interface AuthoredMessage {
    id?: unknown;
    authorUserId?: unknown;
    author_user_id?: unknown;
}

/** What this module uses of ./conversationMessages.js. */
interface MessageRows {
    getMessages(id: string, ctx: unknown): Promise<unknown[]>;
    replaceMessages(id: string, type: string, messages: unknown, ctx: unknown): Promise<unknown>;
    appendMessages(id: string, type: string, messages: unknown[], ctx: unknown, opts?: { wholeConversation?: boolean }): Promise<unknown>;
}

/** The author of the rows `callerId` adds to a shared thread of `ownerId`: the caller, or null for the owner. */
export function writerOf(callerId: string | null | undefined, ownerId: string | null | undefined): string | null {
    return typeof callerId === 'string' && callerId && callerId !== ownerId ? callerId : null;
}

/** The author each stored row was written with, by id. */
function storedAuthors(stored: readonly unknown[]): Map<string, string | null> {
    const authors = new Map<string, string | null>();
    for (const s of stored) {
        if (!s || typeof s !== 'object') continue;
        const { id, authorUserId } = s as AuthoredMessage;
        if (typeof id === 'string' && id) authors.set(id, typeof authorUserId === 'string' && authorUserId ? authorUserId : null);
    }
    return authors;
}

/**
 * `messages` with the author of every row set by the rule above: a stored row's from `stored`, any other row's
 * `writer`. Rows that are no object pass as they are; the caller's objects are not changed.
 */
export function withThreadAuthors<T>(messages: readonly T[], stored: readonly unknown[] | null | undefined, writer: string | null): T[] {
    const known = storedAuthors(stored ?? []);
    return messages.map((m) => {
        if (!m || typeof m !== 'object') return m;
        const { id } = m as AuthoredMessage;
        const author = typeof id === 'string' && known.has(id) ? known.get(id) ?? null : writer;
        const { authorUserId: _claimed, author_user_id: _claimedColumn, ...rest } = m as T & AuthoredMessage;
        return (author ? { ...rest, authorUserId: author } : rest) as T;
    });
}

/**
 * Write `messages` (the caller's full array) into the shared thread `id`: append the rows it has that are not stored
 * yet, or rewrite when it is shorter, every row with its author. `writer`: writerOf(caller, owner).
 */
export async function appendNewMessages(id: string, type: 'agent' | 'direct', messages: unknown, ctx: unknown, writer: string | null = null): Promise<unknown> {
    const rows = nodeRequire('./conversationMessages.js') as MessageRows;
    const { fallback } = nodeRequire('../../utils/bestEffort') as { fallback: <V>(label: string, err: unknown, value: V) => V };
    const stored = await rows.getMessages(id, ctx).catch((e: unknown) => fallback<unknown[] | null>('stores/agent/sharedThreadWrite:appendNewMessages', e, null));
    const storedCount = Array.isArray(stored) ? stored.length : 0;
    if (!Array.isArray(messages)) return rows.replaceMessages(id, type, messages || [], ctx);

    const authored = withThreadAuthors(messages, stored, writer);
    if (authored.length < storedCount) return rows.replaceMessages(id, type, authored, ctx);
    const tail = authored.slice(storedCount);
    if (tail.length === 0) return undefined;
    // The stored rows plus the tail are the whole conversation: a thread shared before its first turn, or while still
    // on its legacy blob, reads its rows from now on (the blob's messages carry no id, and a card hangs on that id).
    return rows.appendMessages(id, type, tail, ctx, { wholeConversation: true });
}
