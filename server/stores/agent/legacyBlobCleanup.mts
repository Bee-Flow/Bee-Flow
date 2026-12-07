/**
 * legacyBlobCleanup.mts: removes the legacy messages_json copy of agent and direct conversations, once per
 * installation (migrations/conversation-legacy-copy-cleanup-2026-12.js, on the boot ladder).
 *
 * Before a full write switched a conversation to its rows (./conversationOrder.mts readFromRows), a full write stored
 * the messages twice: as rows in conversation_messages, encrypted per the organisation's policy, and as an unencrypted
 * JSON copy in messages_json, with messages_migrated left FALSE. A conversation that is opened again is switched by the
 * read (./mirroredRows.mts readRowsIfMirrored); this does the same for every conversation nobody opens again:
 *
 *   - a conversation still read from its copy whose rows mirror it is switched to its rows and the copy is emptied,
 *     by readRowsIfMirrored itself: the same check, under the same per-conversation lock and transaction;
 *   - one that has no rows is left to the background migration of the next read, one whose rows do not mirror its
 *     copy stays on its copy (nothing proves which of the two is right), both counted (notMirrored); a copy that
 *     cannot be read here is left too and counted (unreadable: a copy sealed with a session
 *     key, rows that do not open without the owner's session key, a project key that cannot be produced);
 *   - the copy of a conversation that already reads from its rows is emptied (./conversationMessages.js
 *     blankMessageBlobs).
 *
 * Idempotent: a switched conversation no longer matches, and a second run finds only what the first one left.
 * Conversations are read in batches by id. Only counts leave this module; conversation ids at debug level.
 */

import { createRequire } from 'node:module';

const nodeRequire = createRequire(import.meta.url);

type ConversationType = 'agent' | 'direct';

interface Db {
    getAll(sql: string, params?: unknown[]): Promise<Record<string, unknown>[]>;
    getOne(sql: string, params?: unknown[]): Promise<Record<string, unknown> | null>;
}

interface LegacyRow {
    id: string;
    user_id: string | null;
    project_id: string | null;
    crypto_scope: string | null;
    messages_json: string;
}

export interface CleanupCounts {
    /** Switched to their rows, copy emptied. */
    switched: number;
    /** Rows that do not mirror the copy, or no rows: left to the background migration. */
    notMirrored: number;
    /** A copy or rows that cannot be read here: left as they are. */
    unreadable: number;
    /** Copies emptied of conversations that already read from their rows. */
    blanked: { agent: number; direct: number };
}

const TABLES: ReadonlyArray<[ConversationType, string]> = [['agent', 'agent_conversations'], ['direct', 'direct_conversations']];

/** Still read from a non-empty copy. */
const READS_COPY = `c.messages_migrated IS NOT TRUE AND c.messages_json IS NOT NULL AND c.messages_json NOT IN ('', '[]')`;
const HAS_ROWS = 'EXISTS (SELECT 1 FROM conversation_messages m WHERE m.conversation_id = c.id)';

/** The copy's messages, or null when it is not a plain JSON array (sealed with a session key, or not JSON). */
function copiedMessages(raw: string): Array<{ role?: unknown; content?: unknown }> | null {
    try {
        const parsed: unknown = JSON.parse(raw);
        return Array.isArray(parsed) ? parsed : null;
    } catch {
        return null;
    }
}

/** The context that opens the conversation's rows: the store's own rule (crypto_scope), with no session key. */
function rowContext(type: ConversationType, row: LegacyRow): Promise<unknown> {
    const store = nodeRequire(type === 'direct' ? './directConversations.js' : './agentConversations.js') as {
        _rowCrypto(row: LegacyRow): Promise<unknown>;
    };
    return store._rowCrypto(row);
}

/** Switch one conversation if its rows mirror its copy. */
async function switchOne(type: ConversationType, row: LegacyRow): Promise<keyof Omit<CleanupCounts, 'blanked'>> {
    const { readRowsIfMirrored } = nodeRequire('./mirroredRows.mts') as typeof import('./mirroredRows.mts');
    const messages = copiedMessages(row.messages_json);
    if (!messages) return 'unreadable';
    try {
        const ctx = await rowContext(type, row);
        return (await readRowsIfMirrored(row.id, type, messages, ctx)) ? 'switched' : 'notMirrored';
    } catch (e) {
        // No message text in an error of the key or the rows; the code only, at debug level.
        debugLog(`[LegacyBlobCleanup] ${type} conversation ${row.id} not opened: ${(e as { code?: unknown })?.code ?? 'error'}`);
        return 'unreadable';
    }
}

function debugLog(line: string): void {
    (nodeRequire('../../telemetry/log') as { debug(...args: unknown[]): void }).debug(line);
}

/** Run the cleanup over both conversation tables. `batchSize`: conversations read per query. */
export async function cleanUpLegacyBlobs({ batchSize = 200 }: { batchSize?: number } = {}): Promise<CleanupCounts> {
    const db = nodeRequire('../../db') as Db;
    await (nodeRequire('./initSchema') as { initDB(): Promise<void> }).initDB();
    const { initMessagesTable, blankMessageBlobs } = nodeRequire('./conversationMessages.js') as {
        initMessagesTable(): Promise<void>;
        blankMessageBlobs(): Promise<{ agent: number; direct: number }>;
    };
    await initMessagesTable();

    const counts: CleanupCounts = { switched: 0, notMirrored: 0, unreadable: 0, blanked: { agent: 0, direct: 0 } };
    for (const [type, table] of TABLES) {
        const noRows = await db.getOne(`SELECT COUNT(*)::int AS n FROM ${table} c WHERE ${READS_COPY} AND NOT ${HAS_ROWS}`);
        counts.notMirrored += Number(noRows?.n) || 0;
        let cursor = '';
        for (;;) {
            const batch = await db.getAll(
                `SELECT c.id, c.user_id, c.project_id, c.crypto_scope, c.messages_json FROM ${table} c
                  WHERE ${READS_COPY} AND ${HAS_ROWS} AND c.id > $1 ORDER BY c.id LIMIT $2`,
                [cursor, batchSize],
            ) as unknown as LegacyRow[];
            for (const row of batch) {
                const outcome = await switchOne(type, row);
                counts[outcome]++;
                if (outcome !== 'switched') debugLog(`[LegacyBlobCleanup] ${type} conversation ${row.id} left: ${outcome}`);
            }
            if (batch.length < batchSize) break;
            cursor = batch[batch.length - 1].id;
        }
    }
    counts.blanked = await blankMessageBlobs();
    return counts;
}
