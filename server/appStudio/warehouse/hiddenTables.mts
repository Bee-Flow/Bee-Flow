/**
 * The warehouse's hidden tables in an app's own schema (`app_<id>`), beside its raw tables. They
 * are not in the data model, so no screen, binding or tool can name them, and their names start
 * with `_bf_` (no table key can). Each is a registered copy of the erase register (erase.mts):
 * `ensureHiddenTables` refuses to create one that is not.
 *
 *   _bf_load_state   one row per source: the run that last wrote a chunk, where it stopped (the
 *                    cursor value and the page or link to read next). Written in the same
 *                    transaction as the chunk, so data and checkpoint commit together.
 *   _bf_rejects      a value of a source row that could not be stored: the run, the source, the
 *                    table, the row's key, the field and that cell's text, and why; and the
 *                    keyed hashes of the row's subject values, so erasing the person finds it.
 *                    Never the rest of the row. Kept STUDIO_WH_REJECT_DAYS.
 *   _bf_suppressed   the hash of every erased key per table, and the keyed hash of every erased
 *                    person's value: a load skips those keys and those people.
 *   _bf_inbox        the events pushed to a push source that no load run applied yet; dropped by
 *                    the run that applied them (inboxCopy.mts).
 *   _bf_inbox_count  how many events wait per push source, kept with the events (inboxCopy.mts).
 *   _bf_erase_marks  one counter per raw table that every erase raises (erase.mts): a refresh that
 *                    filled while an erase ran fills again.
 */

import { ERASE_MARKS_DDL, assertRegisteredTable, type TxRun } from './erase.mts';
import { INBOX_COUNT_DDL, INBOX_DDL, INBOX_INDEX } from './inboxCopy.mts';

export const HIDDEN_TABLE_DDL: Readonly<Record<string, string>> = Object.freeze({
    _bf_load_state: `CREATE TABLE IF NOT EXISTS "_bf_load_state" (
        source_id TEXT PRIMARY KEY,
        run BIGINT NOT NULL,
        cursor TEXT,
        page TEXT,
        done BOOLEAN NOT NULL DEFAULT FALSE,
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )`,
    _bf_rejects: `CREATE TABLE IF NOT EXISTS "_bf_rejects" (
        run BIGINT NOT NULL,
        source_id TEXT,
        table_id TEXT NOT NULL,
        step_id TEXT,
        row_key TEXT NOT NULL,
        field TEXT NOT NULL,
        cell_text TEXT,
        reason TEXT NOT NULL,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )`,
    _bf_suppressed: `CREATE TABLE IF NOT EXISTS "_bf_suppressed" (
        table_id TEXT NOT NULL,
        key_hash TEXT NOT NULL,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        PRIMARY KEY (table_id, key_hash)
    )`,
    // The events a push source received and no load run applied yet (inboxCopy.mts, inbox.mts).
    _bf_inbox: INBOX_DDL,
    _bf_inbox_count: INBOX_COUNT_DDL,
    _bf_erase_marks: ERASE_MARKS_DDL,
});

const INDEXES: readonly string[] = Object.freeze([
    // The keyed hashes of the subject values of the row a reject came from (rawRows.mts subjectSuppressHash).
    'ALTER TABLE "_bf_rejects" ADD COLUMN IF NOT EXISTS subject_hashes JSONB',
    'CREATE INDEX IF NOT EXISTS "_bf_rejects_run" ON "_bf_rejects" (run)',
    'CREATE INDEX IF NOT EXISTS "_bf_rejects_key" ON "_bf_rejects" (table_id, row_key)',
    INBOX_INDEX,
]);

/** Create the hidden tables the load path writes (idempotent), inside the caller's app transaction. */
export async function ensureHiddenTables(run: TxRun): Promise<void> {
    for (const [name, ddl] of Object.entries(HIDDEN_TABLE_DDL)) {
        assertRegisteredTable(name);
        await run(ddl);
    }
    for (const sql of INDEXES) await run(sql);
}
