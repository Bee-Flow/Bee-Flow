/**
 * deletionQueue.mts: the queries of jobs/conversationFileSweep.mts on storage_object_deletions, the queue that
 * the conversation deletes fill (stores/agent/conversationFiles.mts, which owns the table).
 *
 * An object is deleted only when nothing in the database still refers to its key: another conversation's
 * messages (conversation_files) or one of the other features that keep a storage key in a column of their own
 * (REFERENCE_COLUMNS). An image's row in image_assets is the asset record of the chat image itself, not a
 * reference: it goes with the object.
 *
 * Every function takes the caller's `query` (one connection under the sweep's lock), so nothing here holds
 * state.
 */

export type Query = (sql: string, params?: unknown[]) => Promise<{ rows: Record<string, unknown>[] }>;

/** The columns outside the chat that hold a storage key of their own feature. A key named in one is kept. */
export const REFERENCE_COLUMNS: ReadonlyArray<readonly [table: string, column: string]> = Object.freeze([
    ['conversation_files', 'storage_key'],
    ['documents', 'original_storage_key'],
    ['notebook_sources', 'storage_key'],
    ['webpage_sources', 'storage_key'],
    ['word_templates', 'storage_key'],
    ['compliance_evidence', 'storage_key'],
    ['transcriptions', 'audio_storage_key'],
    ['automation_generated_files', 'storage_key'],
    ['automation_form_uploads', 'storage_key'],
    ['automation_run_tables', 'storage_key'],
    // A file in Documents (stores/document/libraryFiles.mts): its versions' keys are plain columns (only their facts
    // are sealed). Its bytes live under users/<owner>/library/, which no conversation records, so this is a guard.
    ['studio_document_file_versions', 'storage_key'],
] as const);

/** A failed delete waits 2^attempts minutes, at most this long, before the next try. */
export const MAX_BACKOFF_SECONDS = 6 * 60 * 60;

export interface DueDeletion { key: string; attempts: number }

/** The tables of `names` this database has. */
async function presentTables(query: Query, names: readonly string[]): Promise<Set<string>> {
    const { rows } = await query(
        'SELECT n AS name FROM unnest($1::text[]) AS t(n) WHERE to_regclass(n) IS NOT NULL',
        [names],
    );
    return new Set(rows.map((r) => String(r.name)));
}

/** Up to `limit` queued keys whose next try is due, oldest first. */
export async function dueDeletions(query: Query, limit: number): Promise<DueDeletion[]> {
    const { rows } = await query(
        `SELECT storage_key, attempts FROM storage_object_deletions
          WHERE next_attempt_at <= NOW() ORDER BY next_attempt_at, queued_at LIMIT $1`,
        [limit],
    );
    return rows.map((r) => ({ key: String(r.storage_key), attempts: Number(r.attempts) || 0 }));
}

/** The `table.column` pairs of REFERENCE_COLUMNS this database has (a feature's table or column may not exist yet). */
async function presentColumns(query: Query): Promise<Set<string>> {
    const { rows } = await query(
        `SELECT c.table_name, c.column_name FROM information_schema.columns c
           JOIN unnest($1::text[], $2::text[]) AS t(tb, col) ON c.table_name = t.tb AND c.column_name = t.col
          WHERE c.table_schema = current_schema()`,
        [REFERENCE_COLUMNS.map(([table]) => table), REFERENCE_COLUMNS.map(([, column]) => column)],
    );
    return new Set(rows.map((r) => `${String(r.table_name)}.${String(r.column_name)}`));
}

/** Which of `keys` something in the database still refers to. */
export async function referencedKeys(query: Query, keys: readonly string[]): Promise<Set<string>> {
    if (keys.length === 0) return new Set();
    const present = await presentColumns(query);
    // Table and column names come from REFERENCE_COLUMNS above, never from a caller.
    const parts = REFERENCE_COLUMNS.filter(([table, column]) => present.has(`${table}.${column}`))
        .map(([table, column]) => `SELECT ${column} AS k FROM ${table} WHERE ${column} = ANY($1::text[])`);
    if (parts.length === 0) return new Set();
    const { rows } = await query(parts.join(' UNION '), [keys]);
    return new Set(rows.map((r) => String(r.k)));
}

/** Take keys off the queue without deleting their objects (something still refers to them). */
export async function dropFromQueue(query: Query, keys: readonly string[]): Promise<void> {
    if (keys.length === 0) return;
    await query('DELETE FROM storage_object_deletions WHERE storage_key = ANY($1::text[])', [keys]);
}

/** After their objects were deleted: the image asset records of those keys, then the queue rows. */
export async function finishDeletions(query: Query, keys: readonly string[]): Promise<void> {
    if (keys.length === 0) return;
    if ((await presentTables(query, ['image_assets'])).size > 0) {
        await query('DELETE FROM image_assets WHERE storage_key = ANY($1::text[])', [keys]);
    }
    await dropFromQueue(query, keys);
}

/** The wait before try number `attempts + 1`, in seconds. */
export function backoffSeconds(attempts: number): number {
    return Math.min(MAX_BACKOFF_SECONDS, 60 * 2 ** Math.max(0, Math.min(attempts, 20)));
}

/** A delete failed: count it, and try again after the back-off. `reason` is an error class, never a message. */
export async function postponeDeletion(query: Query, key: string, attempts: number, reason: string): Promise<void> {
    await query(
        `UPDATE storage_object_deletions
            SET attempts = $2, next_attempt_at = NOW() + make_interval(secs => $3), last_error = $4
          WHERE storage_key = $1`,
        [key, attempts + 1, backoffSeconds(attempts + 1), reason.slice(0, 120)],
    );
}

export interface QueueStats { pending: number; failing: number; oldestSeconds: number }

/** How long the queue is, how many entries have failed at least `failingAfter` times, and the age of the oldest. */
export async function queueStats(query: Query, failingAfter: number): Promise<QueueStats> {
    const { rows } = await query(
        `SELECT COUNT(*)::int AS pending, COUNT(*) FILTER (WHERE attempts >= $1)::int AS failing,
                COALESCE(EXTRACT(EPOCH FROM NOW() - MIN(queued_at)), 0)::int AS oldest
           FROM storage_object_deletions`,
        [failingAfter],
    );
    const r = rows[0] ?? {};
    return { pending: Number(r.pending) || 0, failing: Number(r.failing) || 0, oldestSeconds: Number(r.oldest) || 0 };
}
