/**
 * stores/studioAppData/mailFileImports.mts: the log of a mailbox connector's file import
 * (studio_app_mail_file_imports, DDL in ./schema.js and MAIL_IMPORT_DDL below). One row per file
 * the import handled: imported (with its counts), skipped (with the problem code and message of
 * appStudio/mailboxFileImportRun.mts), or importing (a large file on its way in, with the rows
 * written so far). A row also keeps where the attachment was (message, attachment id), so a
 * skipped file can be imported again. Only the newest rows of a connector are kept; how many is
 * STUDIO_MAIL_IMPORT_LOG_KEEP (default 200, 0 = unlimited). The rows go with their app and with
 * their connector (./connectorSync.js).
 *
 * It also holds the import's ROW LEDGER (studio_app_mail_import_rows): the ids of the rows a
 * connector's import inserted, kept only for an import that removes rows missing from a new file,
 * so that removal can never reach a row a person added by hand.
 */

import { createRequire } from 'node:module';

import type { Queryable } from './actionRuns.mts';
import { envInt } from '../../utils/envNumber.mts';

const nodeRequire = createRequire(import.meta.url);

export const LOG_KEEP_DEFAULT = 200;
const NAME_MAX = 255;
const MESSAGE_MAX = 300;
const REF_MAX = 1000;
/** An import that has not written for this long is shown as stopped part-way. */
export const STALE_IMPORT_MINUTES = 15;
/**
 * An importing attempt whose entry has not written for this long is no longer running: the next
 * attempt at its file removes the rows it added. A running attempt writes its entry at least every
 * HEARTBEAT_MS (30 s, appStudio/mailboxFileImportAttempt.mts), so this sits well above that and well
 * below the 15-minute claim of a connector's sync (./connectorSync.js SYNC_STALE_MS). The same beat
 * keeps that claim fresh (touchSync), so the claim lapses only 15 minutes after the attempt was last
 * heard from: an attempt a crash cut off is dead by the time the next sync can bring the same file
 * in again, however long its sync had been running.
 */
export const LIVE_ATTEMPT_SECONDS = 120;
const LEDGER_CHUNK = 1000;

export { MAIL_IMPORT_DDL } from './mailFileImportsSchema.mts';

/** Where an attachment was, so it can be fetched again. */
export type AttachmentRef = { messageId: string; attachmentId: string; threadKey: string | null; size: number; format: string };

/** What one file's import wrote. */
export type ImportCounts = {
    total: number; inserted: number; updated: number; unchanged: number; removed: number; folded: number; emptyKeys: number;
    /** Failures of the table's derive rules, one per row and rule (the target stayed empty). */
    deriveErrors: number;
    /** The first of those failures: the row of the file (from 1), the rule, the field it left empty, and why. */
    deriveFailures?: DeriveFailureSample[];
};

/** One failure of a derive rule as the log keeps it (column derive_error_sample, JSON). */
export type DeriveFailureSample = { row: number; rule: string; field: string | null; reason: string };
/** The failures one entry keeps, at most (the writer keeps no more than STUDIO_DERIVE_FAILURE_SAMPLE). */
const SAMPLE_MAX = 100;
const SAMPLE_TEXT_MAX = 200;

/** What the import records about one file. */
export type FileImportEntry = {
    file: string;
    outcome: 'imported' | 'skipped';
    rows: number;
    code?: string | null;
    message?: string | null;
    ref?: AttachmentRef | null;
    counts?: Partial<ImportCounts> | null;
    /** The limit a skipped file ran into (rows, or bytes for a file too large). */
    limit?: number | null;
};

/** One logged file as the API shows it. */
export type FileImportLogRow = {
    id: string;
    file: string;
    outcome: 'imported' | 'skipped' | 'importing';
    rows: number;
    code: string | null;
    message: string | null;
    at: string | null;
    counts: Partial<ImportCounts> | null;
    limit: number | null;
    /** A skipped file whose attachment can be fetched again, not tried again yet, and not handled again since. */
    canImportAgain: boolean;
};

/** The rows kept per connector; 0 means no limit. */
export function logKeep(): number {
    return envInt('STUDIO_MAIL_IMPORT_LOG_KEEP', LOG_KEEP_DEFAULT, { min: 0 });
}

const iso = (v: unknown): string | null => (v instanceof Date ? v.toISOString() : (typeof v === 'string' ? v : null));
const num = (v: unknown): number | null => (v === null || v === undefined ? null : Number(v) || 0);
const whole = (v: unknown): number => Math.max(0, Math.floor(Number(v)) || 0);
const text = (v: unknown, max: number): string | null => (typeof v === 'string' && v ? v.slice(0, max) : null);

const COUNT_COLUMNS: ReadonlyArray<[Exclude<keyof ImportCounts, 'deriveFailures'>, string]> = [
    ['total', 'rows_total'], ['inserted', 'rows_new'], ['updated', 'rows_updated'], ['unchanged', 'rows_unchanged'],
    ['removed', 'rows_removed'], ['folded', 'rows_folded'], ['emptyKeys', 'rows_empty_key'],
    ['deriveErrors', 'rows_derive_errors'],
];
/** The placeholders of an entry's insert: thirteen fixed columns, the counts, the limit, the failure sample. */
const INSERT_PARAMS = Array.from({ length: 13 + COUNT_COLUMNS.length + 2 }, (_, i) => `$${i + 1}`).join(', ');

/** A failure sample in the shape the log keeps, whatever came in: bounded, texts cut, nothing else. */
function cleanSample(v: unknown): DeriveFailureSample[] {
    if (!Array.isArray(v)) return [];
    return v.slice(0, SAMPLE_MAX).filter((f) => f && typeof f === 'object').map((f) => {
        const o = f as Record<string, unknown>;
        return {
            row: whole(o.row), rule: String(o.rule ?? '').slice(0, SAMPLE_TEXT_MAX),
            field: typeof o.field === 'string' ? o.field.slice(0, SAMPLE_TEXT_MAX) : null, reason: String(o.reason ?? '').slice(0, SAMPLE_TEXT_MAX),
        };
    });
}

/** The failure sample of an entry's counts as the column holds it (JSON), or null. */
function sampleParam(counts: Partial<ImportCounts> | null | undefined): string | null {
    const sample = cleanSample(counts?.deriveFailures);
    return sample.length ? JSON.stringify(sample) : null;
}

function sampleOf(v: unknown): DeriveFailureSample[] {
    if (typeof v !== 'string' || !v) return [];
    try { return cleanSample(JSON.parse(v)); } catch { return []; }
}

function countsOf(r: Record<string, unknown>): Partial<ImportCounts> | null {
    const out: Partial<ImportCounts> = {};
    for (const [k, col] of COUNT_COLUMNS) { const v = num(r[col]); if (v !== null) out[k] = v; }
    const sample = sampleOf(r.derive_error_sample);
    if (sample.length) out.deriveFailures = sample;
    return Object.keys(out).length ? out : null;
}

function refParams(ref: AttachmentRef | null | undefined): unknown[] {
    return ref
        ? [text(ref.messageId, REF_MAX), text(ref.attachmentId, REF_MAX * 4), text(ref.threadKey, REF_MAX), whole(ref.size), text(ref.format, 10)]
        : [null, null, null, null, null];
}

function countParams(counts: Partial<ImportCounts> | null | undefined): unknown[] {
    return COUNT_COLUMNS.map(([k]) => (counts && counts[k] !== undefined ? whole(counts[k]) : null));
}

const STALE = `NOW() - INTERVAL '${STALE_IMPORT_MINUTES} minutes'`;
const LIVE = `NOW() - INTERVAL '${LIVE_ATTEMPT_SECONDS} seconds'`;

/** The key of one attached file in the log: its message, its name as the log keeps it, and its size. */
export function fileImportKey(messageId: string, file: string, size: unknown): string {
    return `${messageId}\u0000${String(file).slice(0, NAME_MAX)}\u0000${whole(size)}`;
}

/**
 * A newer entry of the same file exists: a sync or "Import again" handled the file after this
 * entry (imported it, is importing it, or skipped it again with an entry of its own). Importing
 * from this entry then would add the file's rows a second time.
 */
const SUPERSEDED = `EXISTS (SELECT 1 FROM studio_app_mail_file_imports n
    WHERE n.app_id = studio_app_mail_file_imports.app_id AND n.connector_id = studio_app_mail_file_imports.connector_id
      AND n.id > studio_app_mail_file_imports.id AND n.message_id = studio_app_mail_file_imports.message_id
      AND n.file_name = studio_app_mail_file_imports.file_name AND n.file_size IS NOT DISTINCT FROM studio_app_mail_file_imports.file_size)`;

/** An entry "Import again" can take: a skipped file (or one that stopped importing long ago) with its attachment, not tried again, not handled since. */
const RETRYABLE = `retried_at IS NULL AND message_id IS NOT NULL AND attachment_id IS NOT NULL
    AND (outcome = 'skipped' OR (outcome = 'importing' AND COALESCE(updated_at, created_at) < ${STALE}))
    AND NOT ${SUPERSEDED}`;

function rowOf(r: Record<string, unknown>): FileImportLogRow {
    const stale = r.outcome === 'importing' && r.is_stale === true;
    const outcome = stale ? 'skipped' : (r.outcome === 'imported' || r.outcome === 'importing' ? r.outcome : 'skipped');
    return {
        id: String(r.id),
        file: String(r.file_name),
        outcome,
        rows: Number(r.rows_written) || 0,
        code: stale ? 'interrupted' : (typeof r.problem_code === 'string' ? r.problem_code : null),
        message: typeof r.problem_message === 'string' ? r.problem_message : null,
        at: iso(r.created_at),
        counts: countsOf(r),
        limit: num(r.problem_limit),
        canImportAgain: outcome === 'skipped' && !r.retried_at && r.superseded !== true && typeof r.message_id === 'string' && typeof r.attachment_id === 'string',
    };
}

const SELECT = `SELECT id, file_name, outcome, rows_written, problem_code, problem_message, problem_limit, created_at, message_id, attachment_id,
    thread_key, file_size, file_format, retried_at, derive_error_sample, ${COUNT_COLUMNS.map(([, c]) => c).join(', ')},
    (COALESCE(updated_at, created_at) < ${STALE}) AS is_stale, ${SUPERSEDED} AS superseded
    FROM studio_app_mail_file_imports`;

type RetryTarget = { file: string; ref: AttachmentRef };

function retryTargetOf(r: Record<string, unknown> | undefined): RetryTarget | null {
    if (!r) return null;
    return {
        file: String(r.file_name),
        ref: { messageId: String(r.message_id), attachmentId: String(r.attachment_id), threadKey: typeof r.thread_key === 'string' ? r.thread_key : null, size: Number(r.file_size) || 0, format: String(r.file_format || '') },
    };
}

/**
 * The import's row ledger: which rows a connector's import inserted, per table. A row an import
 * attempt is still writing carries that attempt (its log entry id) and the file it came from
 * (`file_ref`); when the file is done the attempt is settled: the rows stay in the ledger untagged
 * (an import that removes missing rows needs them) or leave it. Rows still tagged with an attempt
 * that is no longer running are what an unfinished import of that file left behind.
 */
function makeRowLedger(db: Queryable) {
    /** Note rows the import inserted; `tag` marks them as written by an attempt still running. */
    async function addRows(appId: string, connectorId: string, tableId: string, ids: string[], tag: { attempt: string; fileRef: string } | null = null): Promise<void> {
        for (let i = 0; i < ids.length; i += LEDGER_CHUNK) {
            const chunk = ids.slice(i, i + LEDGER_CHUNK);
            await db.query(
                `INSERT INTO studio_app_mail_import_rows (app_id, connector_id, table_id, record_id, attempt, file_ref)
                 SELECT $1, $2, $3, unnest($4::text[]), $5, $6
                 ON CONFLICT (app_id, connector_id, record_id) DO UPDATE SET attempt = EXCLUDED.attempt, file_ref = EXCLUDED.file_ref`,
                [appId, connectorId, tableId, chunk, tag?.attempt ?? null, tag?.fileRef ?? null],
            );
        }
    }

    /**
     * The rows earlier, unfinished attempts of this file inserted: tagged with an attempt other
     * than `attempt` whose log entry is not one that is importing right now (importing, and
     * written within LIVE_ATTEMPT_SECONDS).
     */
    async function earlierAttemptRows(appId: string, connectorId: string, fileRef: string, attempt: string): Promise<string[]> {
        const { rows } = await db.query(
            `SELECT record_id FROM studio_app_mail_import_rows r
              WHERE r.app_id = $1 AND r.connector_id = $2 AND r.file_ref = $3 AND r.attempt IS NOT NULL AND r.attempt <> $4
                AND NOT EXISTS (SELECT 1 FROM studio_app_mail_file_imports e
                                 WHERE e.id::text = r.attempt AND e.outcome = 'importing' AND COALESCE(e.updated_at, e.created_at) >= ${LIVE})`,
            [appId, connectorId, fileRef, attempt],
        );
        return rows.map((r) => String(r.record_id));
    }

    /**
     * The file is done: the rows of this attempt, and those of earlier attempts that are no longer
     * running, stay in the ledger untagged (`keep`) or leave it. Rows of another attempt at the
     * file that is still running keep their tag (an "Import again" beside a sync): were it cut off
     * later, the next attempt must still find them.
     */
    async function settleAttempts(appId: string, connectorId: string, fileRef: string, keep: boolean, attempt: string | null): Promise<void> {
        const settled = `app_id = $1 AND connector_id = $2 AND file_ref = $3 AND attempt IS NOT NULL
            AND (attempt = $4 OR NOT EXISTS (SELECT 1 FROM studio_app_mail_file_imports e
                                              WHERE e.id::text = studio_app_mail_import_rows.attempt AND e.outcome = 'importing'
                                                AND COALESCE(e.updated_at, e.created_at) >= ${LIVE}))`;
        await db.query(keep
            ? `UPDATE studio_app_mail_import_rows SET attempt = NULL, file_ref = NULL WHERE ${settled}`
            : `DELETE FROM studio_app_mail_import_rows WHERE ${settled}`,
        [appId, connectorId, fileRef, attempt ?? null]);
    }

    /** Every row id the connector's import inserted into a table. */
    async function rowIds(appId: string, connectorId: string, tableId: string): Promise<string[]> {
        const { rows } = await db.query('SELECT record_id FROM studio_app_mail_import_rows WHERE app_id = $1 AND connector_id = $2 AND table_id = $3',
            [appId, connectorId, tableId]);
        return rows.map((r) => String(r.record_id));
    }

    /** Forget rows that are gone. */
    async function dropRows(appId: string, connectorId: string, ids: string[]): Promise<void> {
        for (let i = 0; i < ids.length; i += LEDGER_CHUNK) {
            await db.query('DELETE FROM studio_app_mail_import_rows WHERE app_id = $1 AND connector_id = $2 AND record_id = ANY($3::text[])',
                [appId, connectorId, ids.slice(i, i + LEDGER_CHUNK)]);
        }
    }

    return { addRows, rowIds, dropRows, earlierAttemptRows, settleAttempts };
}

/** "Import again" (which entries it can take), the files the log has as imported, and the files importing right now. */
function makeRetries(db: Queryable, ready: () => Promise<unknown>) {
    /** Where the attachment of an entry "Import again" can take was, without claiming it. */
    async function retryable(appId: string, connectorId: string, id: string): Promise<RetryTarget | null> {
        await ready();
        const { rows } = await db.query(
            `SELECT file_name, message_id, attachment_id, thread_key, file_size, file_format FROM studio_app_mail_file_imports
              WHERE id = $1 AND app_id = $2 AND connector_id = $3 AND ${RETRYABLE}`,
            [id, appId, connectorId],
        );
        return retryTargetOf(rows[0]);
    }

    /**
     * Claim a skipped entry for "Import again": answers where its attachment was, once. A second
     * claim of the same entry (a double click, two tabs) answers null, and so does an entry whose
     * file was handled again since (a newer entry of the same file).
     */
    async function claimRetry(appId: string, connectorId: string, id: string): Promise<RetryTarget | null> {
        await ready();
        const { rows } = await db.query(
            `UPDATE studio_app_mail_file_imports SET retried_at = NOW()
              WHERE id = $1 AND app_id = $2 AND connector_id = $3 AND ${RETRYABLE}
              RETURNING file_name, message_id, attachment_id, thread_key, file_size, file_format`,
            [id, appId, connectorId],
        );
        return retryTargetOf(rows[0]);
    }

    /**
     * The files of these messages the log has as imported, as fileImportKey keys: a sync that
     * failed after a file went in finds that mail again, and must not import the file twice.
     */
    async function importedKeys(appId: string, connectorId: string, messageIds: string[]): Promise<Set<string>> {
        if (!messageIds.length) return new Set();
        await ready();
        const { rows } = await db.query(
            `SELECT message_id, file_name, file_size FROM studio_app_mail_file_imports
              WHERE app_id = $1 AND connector_id = $2 AND outcome = 'imported' AND message_id = ANY($3::text[])`,
            [appId, connectorId, messageIds],
        );
        return new Set(rows.map((r) => fileImportKey(String(r.message_id), String(r.file_name), r.file_size)));
    }

    /**
     * Whether an attempt at this file (message, name, size) is importing right now: an importing
     * entry written within LIVE_ATTEMPT_SECONDS, the same liveness the row ledger uses.
     */
    async function importingNow(appId: string, connectorId: string, f: { messageId: string; file: string; size: number }): Promise<boolean> {
        await ready();
        const { rows } = await db.query(
            `SELECT 1 FROM studio_app_mail_file_imports
              WHERE app_id = $1 AND connector_id = $2 AND outcome = 'importing' AND message_id = $3 AND file_name = $4
                AND file_size IS NOT DISTINCT FROM $5 AND COALESCE(updated_at, created_at) >= ${LIVE} LIMIT 1`,
            [appId, connectorId, f.messageId, String(f.file).slice(0, NAME_MAX), whole(f.size)],
        );
        return rows.length > 0;
    }

    return { retryable, claimRetry, importedKeys, importingNow };
}

export function makeMailFileImportStore(db: Queryable, { ready = async () => {}, keep = logKeep }: { ready?: () => Promise<unknown>; keep?: () => number } = {}) {
    async function trim(appId: string, connectorId: string): Promise<void> {
        const limit = keep();
        if (limit <= 0) return;
        await db.query(
            `DELETE FROM studio_app_mail_file_imports
              WHERE app_id = $1 AND connector_id = $2
                AND id NOT IN (SELECT id FROM studio_app_mail_file_imports WHERE app_id = $1 AND connector_id = $2 ORDER BY id DESC LIMIT $3)`,
            [appId, connectorId, limit],
        );
    }

    async function insert(appId: string, connectorId: string, ownerUserId: string, e: FileImportEntry | (Omit<FileImportEntry, 'outcome'> & { outcome: 'importing' })): Promise<string> {
        const { rows } = await db.query(
            `INSERT INTO studio_app_mail_file_imports (app_id, connector_id, owner_user_id, file_name, outcome, rows_written, problem_code, problem_message,
                message_id, attachment_id, thread_key, file_size, file_format, ${COUNT_COLUMNS.map(([, c]) => c).join(', ')}, problem_limit, derive_error_sample, updated_at)
             VALUES (${INSERT_PARAMS}, NOW()) RETURNING id`,
            [appId, connectorId, ownerUserId, String(e.file).slice(0, NAME_MAX), e.outcome === 'imported' || e.outcome === 'importing' ? e.outcome : 'skipped',
                whole(e.rows), e.code ?? null, e.message ? String(e.message).slice(0, MESSAGE_MAX) : null, ...refParams(e.ref), ...countParams(e.counts),
                'limit' in e && e.limit ? whole(e.limit) : null, sampleParam(e.counts)],
        );
        return String(rows[0]?.id ?? '');
    }

    /** Append the entries of one run and drop what is past the newest `keep` rows of the connector. */
    async function record(appId: string, connectorId: string, ownerUserId: string, entries: FileImportEntry[]): Promise<void> {
        if (!entries.length) return;
        await ready();
        for (const e of entries) await insert(appId, connectorId, ownerUserId, e);
        await trim(appId, connectorId);
    }

    /** A file on its way in: its entry, shown as importing until `finish`. Answers the entry id. */
    async function start(appId: string, connectorId: string, ownerUserId: string, e: { file: string; ref?: AttachmentRef | null; total: number }): Promise<string> {
        await ready();
        const id = await insert(appId, connectorId, ownerUserId, { file: e.file, outcome: 'importing', rows: 0, ref: e.ref, counts: { total: e.total } });
        await trim(appId, connectorId);
        return id;
    }

    /** How many rows of an importing file are written so far. */
    async function progress(id: string, rows: number): Promise<void> {
        await db.query('UPDATE studio_app_mail_file_imports SET rows_written = $2, updated_at = NOW() WHERE id = $1', [id, whole(rows)]);
    }

    /** The outcome of an importing file. */
    async function finish(id: string, e: FileImportEntry): Promise<void> {
        const counts = countParams(e.counts);
        await db.query(
            `UPDATE studio_app_mail_file_imports SET outcome = $2, rows_written = $3, problem_code = $4, problem_message = $5,
                ${COUNT_COLUMNS.map(([, c], i) => `${c} = COALESCE($${6 + i}, ${c})`).join(', ')}, problem_limit = $${6 + COUNT_COLUMNS.length},
                derive_error_sample = COALESCE($${7 + COUNT_COLUMNS.length}, derive_error_sample), updated_at = NOW() WHERE id = $1`,
            [id, e.outcome === 'imported' ? 'imported' : 'skipped', whole(e.rows), e.code ?? null, e.message ? String(e.message).slice(0, MESSAGE_MAX) : null, ...counts,
                e.limit ? whole(e.limit) : null, sampleParam(e.counts)],
        );
    }

    /** The newest entries of one connector, newest first. */
    async function list(appId: string, connectorId: string, limit: number): Promise<FileImportLogRow[]> {
        await ready();
        const { rows } = await db.query(`${SELECT} WHERE app_id = $1 AND connector_id = $2 ORDER BY id DESC LIMIT $3`,
            [appId, connectorId, Math.max(1, Math.floor(limit) || 1)]);
        return rows.map(rowOf);
    }

    return { record, start, progress, finish, list, ...makeRetries(db, ready), ...makeRowLedger(db) };
}

export type MailFileImportStore = ReturnType<typeof makeMailFileImportStore>;

let singleton: MailFileImportStore | null = null;

/** The store over the app's database, created on first use (awaits the data store's init). */
export function mailFileImportStore(): MailFileImportStore {
    if (!singleton) {
        const dbMod = nodeRequire('../../db') as { run: (sql: string, params?: unknown[]) => Promise<{ rows: Record<string, unknown>[]; rowCount?: number | null }> };
        singleton = makeMailFileImportStore(
            { query: (sql, params) => dbMod.run(sql, params) },
            { ready: () => (nodeRequire('./schema') as { initDB: () => Promise<unknown> }).initDB() },
        );
    }
    return singleton;
}
