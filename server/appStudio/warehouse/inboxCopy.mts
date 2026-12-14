/**
 * The inbox of push sources as a registered copy of the erase register (erase.mts): the events that
 * wait in `_bf_inbox` until the next load run applies them. They hold the columns of a source's raw
 * table, so an event of an erased person is erased here too (by key, by the person's value in a
 * subject field), and the events are dropped by the run that applied them; an event nobody
 * applied is dropped after STUDIO_WH_INBOX_DAYS (default 7; 0 = kept until applied).
 *
 * THE COUNT. `_bf_inbox_count` keeps the number of waiting events per source, written in the same
 * transaction as the events: a delivery adds what it stored, and every delete of events goes
 * through `dropInboxRows`, which takes off what it deleted. The room check of a delivery reads
 * these few rows, never the events themselves.
 *
 * Kept apart from inbox.mts so the hidden tables (hiddenTables.mts) can create the table without
 * the module that takes deliveries.
 */

import { registerCopy, subjectMatch, TEXT_LIST } from './erase.mts';

export const INBOX_DDL = `CREATE TABLE IF NOT EXISTS "_bf_inbox" (
    seq BIGSERIAL PRIMARY KEY,
    source_id TEXT NOT NULL,
    table_id TEXT NOT NULL,
    row_key TEXT NOT NULL,
    body_json JSONB NOT NULL,
    received_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
)`;

export const INBOX_INDEX = 'CREATE INDEX IF NOT EXISTS "_bf_inbox_source" ON "_bf_inbox" (source_id, seq)';

export const INBOX_COUNT_DDL = `CREATE TABLE IF NOT EXISTS "_bf_inbox_count" (
    source_id TEXT PRIMARY KEY,
    n BIGINT NOT NULL DEFAULT 0
)`;

type CountRun = (sql: string, params?: unknown[]) => Promise<{ rows: Array<Record<string, unknown>>; changes?: number }>;

/**
 * Delete the events `where` names (an SQL condition on `_bf_inbox` with `?` values) and take them
 * off the count of their source, in one statement. Answers how many went.
 */
export async function dropInboxRows(run: CountRun, where: string, params: unknown[]): Promise<number> {
    const { rows } = await run(
        `WITH gone AS (DELETE FROM "_bf_inbox" WHERE ${where} RETURNING source_id),
              per AS (SELECT source_id, COUNT(*)::bigint AS k FROM gone GROUP BY source_id),
              counted AS (UPDATE "_bf_inbox_count" c SET n = GREATEST(0, c.n - per.k) FROM per WHERE c.source_id = per.source_id RETURNING 1)
         SELECT COALESCE(SUM(k), 0)::int AS n FROM per`,
        params,
    );
    return Number(rows[0]?.n) || 0;
}

/** Add `n` events stored now to the count of a source. */
export async function countStored(run: CountRun, sourceId: string, n: number): Promise<void> {
    await run(
        `INSERT INTO "_bf_inbox_count" (source_id, n) VALUES (?, ?)
         ON CONFLICT (source_id) DO UPDATE SET n = "_bf_inbox_count".n + EXCLUDED.n`,
        [sourceId, n],
    );
}

/**
 * The age in seconds of the oldest event waiting for each of `sourceIds` (one statement for all,
 * each by the index on source and number; a source with none waiting is not in the answer).
 */
export async function oldestWaitingIn(run: CountRun, sourceIds: readonly string[]): Promise<Map<string, number>> {
    if (!sourceIds.length) return new Map();
    const { rows } = await run(
        `SELECT s.id AS source_id,
                (SELECT GREATEST(0, EXTRACT(EPOCH FROM (NOW() - i.received_at)))::int FROM "_bf_inbox" i WHERE i.source_id = s.id ORDER BY i.seq LIMIT 1) AS age
           FROM (SELECT jsonb_array_elements_text(?::jsonb) AS id) s`,
        [[...sourceIds]],
    );
    const out = new Map<string, number>();
    for (const r of rows) if (r.age !== null && r.age !== undefined) out.set(String(r.source_id), Number(r.age));
    return out;
}

/** The number of events waiting in the app's inbox, from the count (a few rows, never the events). */
export async function waitingInApp(run: CountRun): Promise<number> {
    const { rows } = await run('SELECT COALESCE(SUM(n), 0)::bigint AS n FROM "_bf_inbox_count"', []);
    return Number(rows[0]?.n) || 0;
}

registerCopy({
    name: 'inbox', owner: 'warehouse push inbox', where: 'app_schema', personal: true,
    matches: (name) => name === '_bf_inbox',
    eraseKeys: async (run, { tableId, keys }) => dropInboxRows(run, `table_id = ? AND row_key IN ${TEXT_LIST}`, [tableId, keys]),
    // An event of the person under another key: found by the person's value in a subject field of the event.
    eraseSubject: async (run, { tableId, value, fields }) => {
        if (!fields.length || !value) return 0;
        const where = fields.map(() => subjectMatch('body_json ->> ?', value)).join(' OR ');
        return dropInboxRows(run, `table_id = ? AND (${where})`, [tableId, ...fields.flatMap((f) => [f, value])]);
    },
    retention: { env: 'STUDIO_WH_INBOX_DAYS', defaultDays: 7 },
});
registerCopy({
    name: 'inbox_count', owner: 'warehouse push inbox', where: 'app_schema', personal: false,
    matches: (name) => name === '_bf_inbox_count',
    retention: { reason: 'One number per push source: how many events wait, never an event.' },
});
