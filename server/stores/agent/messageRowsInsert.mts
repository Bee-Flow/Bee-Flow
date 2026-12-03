/**
 * messageRowsInsert.mts: the one INSERT of conversation_messages rows, used by every write of
 * ./conversationMessages.js and by a finished turn's write (./conversationTurns.js).
 *
 * PostgreSQL takes at most 65535 bound parameters per statement. With ten columns per row, rows go in chunks
 * of CHUNK_SIZE (5000 parameters), which stays well within that and keeps each statement fast. The files the
 * rows carry (`file_keys`, filled by messagesToRows from the plaintext message) are recorded through the same
 * client, so they land in the same transaction as the messages (./conversationFiles.mts).
 */

import { createRequire } from 'node:module';
import { recordConversationFiles } from './conversationFiles.mts';

const nodeRequire = createRequire(import.meta.url);

/** One row as messagesToRows (./conversationMessages.js) builds it. */
export interface MessageInsertRow {
    id: string;
    conversation_id: string;
    conversation_type: string;
    role: string;
    content: string;
    tool_name: string | null;
    meta_json: string;
    seq: number;
    author_user_id?: string | null;
    client_msg_id?: string | null;
    file_keys?: string[];
}

interface Client { query: (sql: string, params?: unknown[]) => Promise<unknown> }

/** Columns per row: the eight message columns, author_user_id and client_msg_id. */
const COLS = 10;
/** Rows per INSERT. */
const CHUNK_SIZE = 500;

function valuesOf(chunk: readonly MessageInsertRow[]): { clauses: string[]; params: unknown[] } {
    const clauses: string[] = [];
    const params: unknown[] = [];
    for (const r of chunk) {
        const at = params.length + 1;
        clauses.push(`(${Array.from({ length: COLS }, (_, i) => `$${at + i}`).join(',')})`);
        params.push(r.id, r.conversation_id, r.conversation_type, r.role, r.content, r.tool_name, r.meta_json, r.seq,
            r.author_user_id ?? null, r.client_msg_id ?? null);
    }
    return { clauses, params };
}

/**
 * Insert message rows through `client` (a transaction), or through the pool without one. `onConflict` is an
 * optional "ON CONFLICT ..." clause.
 */
export async function insertMessageRows(rows: readonly MessageInsertRow[] | null | undefined, client: Client | null, onConflict = ''): Promise<void> {
    if (!rows || rows.length === 0) return;
    const query = client
        ? (sql: string, params?: unknown[]) => client.query(sql, params)
        : (sql: string, params?: unknown[]) => (nodeRequire('../../db') as { run: Client['query'] }).run(sql, params);
    for (let i = 0; i < rows.length; i += CHUNK_SIZE) {
        const { clauses, params } = valuesOf(rows.slice(i, i + CHUNK_SIZE));
        await query(
            `INSERT INTO conversation_messages
                (id, conversation_id, conversation_type, role, content, tool_name, meta_json, seq,
                 author_user_id, client_msg_id)
             VALUES ${clauses.join(',')}
             ${onConflict}`,
            params,
        );
    }
    await recordConversationFiles(query, rows.flatMap((r) => (r.file_keys ?? []).map((k) => [r.conversation_id, k] as const)));
}
