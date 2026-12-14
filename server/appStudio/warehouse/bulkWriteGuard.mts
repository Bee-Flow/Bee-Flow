/**
 * The bulk write guard: the ONE way rows of a source go into a raw table (load runs now,
 * refreshes later). One chunk is one app transaction (`withAppTx` through the engine's
 * `transaction`: the owner, the engine, the app's schema, and the statement time-out of the
 * `load` kind, STUDIO_WH_STATEMENT_TIMEOUT_MS):
 *
 *   1. the byte quota of the warehouse (quota.mts), before the chunk
 *   2. keys in `_bf_suppressed` (erased people) are left out
 *   3. INSERT … SELECT FROM jsonb_to_recordset ON CONFLICT (_bf_key) DO UPDATE, only where the
 *      hash of the values changed (an unchanged row keeps its `_bf_run`), RETURNING whether each
 *      row was new: the row quota (STUDIO_WH_MAX_ROWS_PER_TABLE) is checked on that answer, and
 *      a chunk past it rolls back whole
 *   4. the chunk's rejects, the keys it saw (for a reconcile), the keys the source marked as
 *      deleted (`deletes: "tombstoneField"`: their live rows get `_bf_deleted_at`, as a reconcile
 *      marks them) and the source's checkpoint, in the same transaction: a chunk and its
 *      checkpoint commit together
 *   5. after the commit: the row count and the data version of the table, as every write does
 *      (the same bookkeeping as `writeRecord`, the oracle test compares them), and the hook
 *      "touched values" (nothing yet; a later part keeps the periods a write touched there)
 *
 * No record triggers and no derive rules run on a raw table: it holds what the source gave.
 */

import { createRequire } from 'node:module';

import { ensureHiddenTables } from './hiddenTables.mts';
import { assertRawRows, assertWarehouseBytes } from './quota.mts';
import { newerVersion } from './databaseSourceRules.mts';
import { rowIdOf, subjectSuppressHash, suppressHash, valuesHash, type RawField, type Reject } from './rawRows.mts';
import { TEXT_LIST, type TxRun } from './erase.mts';

const nodeRequire = createRequire(import.meta.url);

type Obj = Record<string, unknown>;
export type GuardApp = { id: string; userId: string; organizationId?: string | null };
/** A raw table as a load writes it; `subjectFields`: the columns that name a person (erase by person). */
export type GuardTable = { id: string; key: string; fields: RawField[]; subjectFields?: unknown };
export type GuardRow = { key: string; values: Obj; version?: string | null; rowNumber?: number | null };
export type Checkpoint = { sourceId: string; cursor: string | null; page: string | null; done?: boolean };
export type ChunkOptions = {
    /** The run (job id) writing: `_bf_run` of every row it changes. */
    run: string;
    sourceId?: string | null;
    /** Where the source is after this chunk; written in the chunk's transaction. */
    checkpoint?: Checkpoint | null;
    rejects?: readonly Reject[];
    /** The run's table of seen keys (a reconcile), or null. */
    seenTable?: string | null;
    /** Every key the chunk read from the source (rejected ones too), for the seen keys. */
    sourceKeys?: readonly string[];
    /** Create the hidden tables first (the first chunk of a run). */
    ensure?: boolean;
    /** Keys the source marked as deleted in this chunk (a tombstone field): their live rows are marked. */
    tombstones?: readonly string[];
    /**
     * A push source's rows come out of order: with the kind of its version ("number", "timestamp",
     * "text"), a row is written only when its version is newer than the one the table has, and of
     * two copies of a key in one chunk the newer one is the one written.
     */
    newer?: string;
};
export type ChunkResult = { inserted: number; updated: number; unchanged: number; suppressed: number; rejected: number; deleted: number };

export type TouchedHook = (ctx: { app: GuardApp; table: GuardTable; keys: readonly string[]; run: string }) => Promise<void>;
let touchedHook: TouchedHook = async () => {};

/** The hook a later part fills with the values a chunk touched; nothing until then. */
export function setTouchedHook(hook: TouchedHook | null): void {
    touchedHook = hook || (async () => {});
}

export interface GuardDeps {
    transaction<T>(ownerId: string, appId: string, opts: { kind: string }, fn: (run: TxRun) => Promise<T>): Promise<T>;
    rowCount(app: GuardApp, tableKey: string): Promise<number>;
    bumpCount(app: GuardApp, tableKey: string, delta: number): Promise<void>;
    bumpVersion(app: GuardApp, tableKey: string): Promise<void>;
    assertBytes(app: GuardApp): Promise<void>;
}

export function realGuardDeps(model: unknown): GuardDeps {
    const book = () => nodeRequire('../actionExecutor/bookkeeping.mts') as typeof import('../actionExecutor/bookkeeping.mts');
    return {
        transaction: (ownerId, appId, opts, fn) => (nodeRequire('../../stores/studioAppDbStore') as { transaction: GuardDeps['transaction'] }).transaction(ownerId, appId, opts, fn),
        rowCount: async (app, tableKey) => {
            const counts = await (nodeRequire('../../stores/studioAppDataStore') as { getRowCounts: (a: string, o: string) => Promise<Record<string, unknown>> }).getRowCounts(app.id, app.userId);
            return Math.max(0, Number(counts?.[tableKey]) || 0);
        },
        bumpCount: (app, tableKey, delta) => book().bumpCount(app, tableKey, delta),
        bumpVersion: (app, tableKey) => book().bumpVersion(app, tableKey),
        assertBytes: async (app) => { await assertWarehouseBytes(app, model); },
    };
}

const qi = (name: string): string => `"${name.replace(/"/g, '""')}"`;
const PG_TYPES: Readonly<Record<string, string>> = Object.freeze({ number: 'numeric', bool: 'boolean', date: 'date', datetime: 'timestamptz' });
const pgTypeOf = (type: string): string => PG_TYPES[type] || 'text';

/** The upsert of one chunk (step 3 in the header). */
function upsertSql(table: GuardTable, newer?: string): string {
    const cols = table.fields.map((f) => qi(f.key));
    const recordCols = ['id text', '_bf_key text', '_bf_hash text', '_bf_run bigint', '_bf_version text', '_bf_row bigint',
        ...table.fields.map((f) => `${qi(f.key)} ${pgTypeOf(f.type)}`)];
    const sets = [...cols.map((c) => `${c} = EXCLUDED.${c}`),
        '"_bf_hash" = EXCLUDED."_bf_hash"', '"_bf_run" = EXCLUDED."_bf_run"', '"_bf_version" = EXCLUDED."_bf_version"',
        '"_bf_row" = EXCLUDED."_bf_row"', '"_bf_deleted_at" = NULL', '"updated_at" = NOW()'];
    const t = qi(table.key);
    return `INSERT INTO ${t} ("id", "created_at", "updated_at", "created_by", "org_id", "_bf_key", "_bf_hash", "_bf_run", "_bf_version", "_bf_row"${cols.length ? ', ' + cols.join(', ') : ''})
        SELECT r.id, NOW(), NOW(), ?, ?, r._bf_key, r._bf_hash, r._bf_run, r._bf_version, r._bf_row${cols.length ? ', ' + cols.map((c) => `r.${c}`).join(', ') : ''}
          FROM jsonb_to_recordset(?::jsonb) AS r(${recordCols.join(', ')})
        ON CONFLICT ("_bf_key") DO UPDATE SET ${sets.join(', ')}
          WHERE (${t}."_bf_hash" IS DISTINCT FROM EXCLUDED."_bf_hash" OR ${t}."_bf_deleted_at" IS NOT NULL)${newer ? ` AND ${newerCondition(t, newer)}` : ''}
        RETURNING (xmax = 0) AS inserted`;
}

/** A row is written over one that has a version only when its own is newer (the version is text; a number or a time compares as that). */
function newerCondition(t: string, kind: string): string {
    const cast = kind === 'number' ? '::numeric' : kind === 'timestamp' ? '::timestamptz' : ' COLLATE "C"';
    return `(${t}."_bf_version" IS NULL OR (EXCLUDED."_bf_version" IS NOT NULL AND EXCLUDED."_bf_version"${cast} > ${t}."_bf_version"${cast}))`;
}

/** The rows of a chunk, one per key (the last one read wins; with `newer`, the one with the newest version), as the recordset takes them. */
function chunkRecords(table: GuardTable, rows: readonly GuardRow[], run: string, newer?: string): Map<string, Obj> {
    const byKey = new Map<string, Obj>();
    const wins = new Map<string, GuardRow>();
    for (const r of rows) {
        const had = wins.get(r.key);
        if (newer && had && newerVersion(had.version, r.version, newer) !== 'b') continue;
        wins.set(r.key, r);
        byKey.set(r.key, {
            ...r.values, id: rowIdOf(table.id, r.key), _bf_key: r.key, _bf_hash: valuesHash(table.fields, r.values),
            _bf_run: Number(run), _bf_version: r.version ?? null, _bf_row: r.rowNumber ?? null,
        });
    }
    return byKey;
}

async function suppressedOf(run: TxRun, tableId: string, keys: readonly string[]): Promise<Set<string>> {
    if (!keys.length) return new Set();
    const hashes = new Map(keys.map((k) => [suppressHash(tableId, k), k]));
    const { rows } = await run(`SELECT key_hash FROM "_bf_suppressed" WHERE table_id = ? AND key_hash IN ${TEXT_LIST}`, [tableId, [...hashes.keys()]]);
    return new Set(rows.map((r) => hashes.get(String(r.key_hash)) as string));
}

/** A value as text, for its suppression hash; null for none or a value that is no single value. */
const textOf = (v: unknown): string | null => (typeof v === 'string' ? v : typeof v === 'number' || typeof v === 'boolean' || typeof v === 'bigint' ? String(v) : null);

const subjectFieldsOf = (table: GuardTable): string[] => (Array.isArray(table.subjectFields) ? table.subjectFields.filter((f): f is string => typeof f === 'string') : []);

/** Of these values, the hashes of the ones an erase of a person suppressed (erase.mts eraseSubjectIn). */
async function suppressedSubjects(run: TxRun, tableId: string, values: Iterable<string>): Promise<Set<string>> {
    const hashes = [...new Set([...values].map((v) => subjectSuppressHash(tableId, v)))];
    if (!hashes.length) return new Set();
    const { rows } = await run(`SELECT key_hash FROM "_bf_suppressed" WHERE table_id = ? AND key_hash IN ${TEXT_LIST}`, [tableId, hashes]);
    return new Set(rows.map((r) => String(r.key_hash)));
}

/**
 * The keys of the rows that name a person an erase suppressed, in one of the table's subject
 * fields; and the rejects of those rows, or of a subject field with such a value, which are left out
 * too. A row about the person that comes back under another key is not loaded again.
 */
async function subjectSuppressed(run: TxRun, table: GuardTable, records: Map<string, Obj>, rejects: readonly Reject[]): Promise<{ keys: Set<string>; rejects: Reject[] }> {
    const fields = subjectFieldsOf(table);
    if (!fields.length) return { keys: new Set(), rejects: [...rejects] };
    const values: string[] = [];
    for (const rec of records.values()) for (const f of fields) { const t = textOf(rec[f]); if (t !== null) values.push(t); }
    for (const r of rejects) {
        if (fields.includes(r.field) && typeof r.cellText === 'string') values.push(r.cellText);
        values.push(...(r.subjects ?? []));
    }
    const hit = await suppressedSubjects(run, table.id, values);
    const named = (t: string | null): boolean => t !== null && hit.has(subjectSuppressHash(table.id, t));
    const keys = new Set([...records.entries()].filter(([, rec]) => fields.some((f) => named(textOf(rec[f])))).map(([k]) => k));
    const rejected = (r: Reject): boolean => (fields.includes(r.field) && named(typeof r.cellText === 'string' ? r.cellText : null)) || (r.subjects ?? []).some(named);
    const rejectKeys = new Set(rejects.filter(rejected).map((r) => r.rowKey));
    return { keys, rejects: rejects.filter((r) => !keys.has(r.rowKey) && !rejectKeys.has(r.rowKey)) };
}

async function writeRejects(run: TxRun, table: GuardTable, o: ChunkOptions): Promise<number> {
    const rejects = o.rejects || [];
    if (!rejects.length) return 0;
    // The row's subject values go with it as keyed hashes only: erasing the person finds the reject.
    const hashes = (r: Reject): string[] | null => (r.subjects?.length ? [...new Set(r.subjects.map((v) => subjectSuppressHash(table.id, v)))] : null);
    const records = rejects.map((r) => ({ row_key: r.rowKey, field: r.field, cell_text: r.cellText, reason: r.reason, subject_hashes: hashes(r) }));
    await run(
        `INSERT INTO "_bf_rejects" (run, source_id, table_id, row_key, field, cell_text, reason, subject_hashes)
         SELECT ?, ?, ?, r.row_key, r.field, r.cell_text, r.reason, r.subject_hashes FROM jsonb_to_recordset(?::jsonb) AS r(row_key text, field text, cell_text text, reason text, subject_hashes jsonb)`,
        [Number(o.run), o.sourceId ?? null, table.id, JSON.stringify(records)],
    );
    return new Set(rejects.map((r) => r.rowKey)).size;
}

/** Mark the live rows whose keys the source marked as deleted; answers how many it marked. */
async function markTombstones(run: TxRun, table: GuardTable, o: ChunkOptions): Promise<number> {
    const keys = [...new Set(o.tombstones || [])];
    if (!keys.length) return 0;
    const { rows } = await run(
        `UPDATE ${qi(table.key)} SET "_bf_deleted_at" = NOW(), "_bf_run" = ?, "updated_at" = NOW()
         WHERE "_bf_key" IN (SELECT jsonb_array_elements_text(?::jsonb)) AND "_bf_deleted_at" IS NULL RETURNING "id"`,
        [Number(o.run), JSON.stringify(keys)],
    );
    return rows.length;
}

/**
 * The source's checkpoint. A null cursor keeps the one there: the cursor is that of the last
 * FINISHED run until another run finishes, so a run that fails for good does not reset it.
 */
async function writeCheckpoint(run: TxRun, runId: string, cp: Checkpoint): Promise<void> {
    await run(
        `INSERT INTO "_bf_load_state" (source_id, run, cursor, page, done, updated_at) VALUES (?, ?, ?, ?, ?, NOW())
         ON CONFLICT (source_id) DO UPDATE SET run = EXCLUDED.run, cursor = COALESCE(EXCLUDED.cursor, "_bf_load_state".cursor),
             page = EXCLUDED.page, done = EXCLUDED.done, updated_at = NOW()`,
        [cp.sourceId, Number(runId), cp.cursor, cp.page, cp.done === true],
    );
}

/** Write one chunk of source rows into a raw table (the steps in the header). */
export async function writeChunk(app: GuardApp, table: GuardTable, rows: readonly GuardRow[], o: ChunkOptions, deps: GuardDeps): Promise<ChunkResult> {
    await deps.assertBytes(app);
    const current = await deps.rowCount(app, table.key);
    const records = chunkRecords(table, rows, o.run, o.newer);
    const result = await deps.transaction(app.userId, app.id, { kind: 'load' }, async (run) => {
        if (o.ensure) await ensureHiddenTables(run);
        const byKey = await suppressedOf(run, table.id, [...records.keys()]);
        // An erased person: their keys, and any row or reject that names them in a subject field.
        const bySubject = await subjectSuppressed(run, table, records, (o.rejects || []).filter((r) => !byKey.has(r.rowKey)));
        const suppressed = new Set([...byKey, ...bySubject.keys]);
        for (const k of suppressed) records.delete(k);
        let inserted = 0; let updated = 0;
        if (records.size) {
            const { rows: out } = await run(upsertSql(table, o.newer), [app.userId, app.organizationId ?? null, JSON.stringify([...records.values()])]);
            inserted = out.filter((r) => r.inserted === true).length;
            updated = out.length - inserted;
            assertRawRows(current, inserted);
        }
        const rejected = await writeRejects(run, table, { ...o, rejects: bySubject.rejects });
        const deleted = await markTombstones(run, table, o);
        if (o.seenTable) {
            const keys = [...new Set([...(o.sourceKeys || []), ...rows.map((r) => r.key)])];
            if (keys.length) await run(`INSERT INTO ${qi(o.seenTable)} (k) SELECT jsonb_array_elements_text(?::jsonb) ON CONFLICT DO NOTHING`, [keys]);
        }
        if (o.checkpoint) await writeCheckpoint(run, o.run, o.checkpoint);
        return { inserted, updated, unchanged: records.size - inserted - updated, suppressed: suppressed.size, rejected, deleted };
    });
    if (result.inserted) await deps.bumpCount(app, table.key, result.inserted);
    if (result.inserted || result.updated || result.deleted) {
        await deps.bumpVersion(app, table.key);
        await touchedHook({ app, table, keys: [...records.keys()], run: o.run });
    }
    return result;
}
