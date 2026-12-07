/**
 * A conversation still read from its legacy messages_json blob whose stored rows already say the same thing (it was
 * last written in full before a full write switched a conversation to its rows, ./conversationOrder.mts readFromRows):
 * the read that finds it switches it to its rows and serves them at once. Used by the readers of
 * ./directConversations.js and ./agentConversations.js.
 *
 * Why the same read: a chat draws an answer's cards (A2UI surfaces) under the answer with that message's id, and the
 * blob's messages carry none. Left to the background migration, the first open after an upgrade showed only text.
 */

import { createRequire } from 'node:module';

const nodeRequire = createRequire(import.meta.url);

/** A message as both copies hold it: only the role and the text are compared. */
interface ComparableMessage {
    role?: unknown;
    content?: unknown;
    [field: string]: unknown;
}

interface Query {
    query(sql: string, params?: unknown[]): Promise<{ rows: Record<string, unknown>[] }>;
}

const db = nodeRequire('../../db') as { withTransaction: <T>(fn: (client: Query) => Promise<T>) => Promise<T> };
const { lockConversation, readFromRows } = nodeRequire('./conversationOrder.mts') as {
    lockConversation(client: Query, type: string, conversationId: string): Promise<void>;
    readFromRows(client: Query, type: string, conversationId: string): Promise<void>;
};

/**
 * Do the rows say what the blob says? Same length, and per position the same role and, where both are text, the
 * same text. Every full write before the switch wrote both copies, so they normally do.
 */
export function rowsMirrorBlob(rows: readonly ComparableMessage[], blob: readonly ComparableMessage[]): boolean {
    if (rows.length !== blob.length) return false;
    return rows.every((r, i) => {
        const b = blob[i];
        if (!b || r.role !== b.role) return false;
        return typeof r.content !== 'string' || typeof b.content !== 'string' || r.content === b.content;
    });
}

/**
 * The conversation's rows, after switching it to them, when they mirror `blobMessages` (the blob as the reader
 * decoded it). Null when they do not (no rows yet, or rows that say something else): the caller serves the blob and
 * the lazy migration takes it from there. `ctx` opens the rows, as for any read.
 */
export async function readRowsIfMirrored<M extends ComparableMessage>(
    conversationId: string,
    type: 'agent' | 'direct',
    blobMessages: readonly ComparableMessage[],
    ctx: unknown,
): Promise<M[] | null> {
    if (!Array.isArray(blobMessages) || blobMessages.length === 0) return null;
    const { getMessages } = nodeRequire('./conversationMessages.js') as { getMessages(id: string, ctx: unknown): Promise<M[]> };
    const rows = await getMessages(conversationId, ctx);
    if (!rowsMirrorBlob(rows, blobMessages)) return null;
    // Under the lock: a write landing between the read and the switch would leave rows this read did not see.
    const switched = await db.withTransaction(async (client) => {
        await lockConversation(client, type, conversationId);
        const { rows: counted } = await client.query(
            'SELECT COUNT(*)::int AS n FROM conversation_messages WHERE conversation_id = $1',
            [conversationId],
        );
        if (Number(counted[0]?.n) !== rows.length) return false;
        await readFromRows(client, type, conversationId);
        return true;
    });
    return switched ? rows : null;
}

/** A full write of a conversation, after its rows were written: see writesLegacyCopy. */
export interface WrittenConversation {
    conversationId: string;
    type: 'agent' | 'direct';
    /** The caller's whole conversation, as it was handed to the row write. */
    messages: readonly ComparableMessage[];
    ctx: unknown;
    /** Did the row write succeed? */
    rowsStored: boolean;
    /** Does the conversation read from its rows (messages_migrated)? */
    readsRows: boolean;
}

/**
 * Does a full write (./directConversations.js updateDirectConversation, ./agentConversations.js updateConversation)
 * still put its messages into the legacy messages_json copy? Only for a conversation that still reads from that copy
 * and whose rows were written but say something else (the copy is then what a reader sees). Rows that mirror the
 * messages (a write to a shared thread that had nothing new to append) switch it to them instead. A write whose rows
 * were not stored leaves the copy as it was: the messages never go into a readable copy in their place.
 */
export async function writesLegacyCopy(w: WrittenConversation): Promise<boolean> {
    if (w.readsRows || !w.rowsStored) return false;
    const { fallback } = nodeRequire('../../utils/bestEffort') as { fallback: <V>(label: string, err: unknown, value: V) => V };
    const switched = await readRowsIfMirrored(w.conversationId, w.type, w.messages, w.ctx)
        .catch((e: unknown) => fallback<unknown[] | null>('stores/agent/mirroredRows:writesLegacyCopy', e, null));
    return !switched;
}
