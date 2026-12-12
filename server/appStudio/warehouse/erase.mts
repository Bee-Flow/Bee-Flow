/**
 * The erase register: every COPY of loaded data the warehouse keeps, with how a person's data is
 * erased from it and how long it is kept. No copy without an erase path: a table in the app's
 * schema whose name starts with `_bf_` and that no entry claims fails the phase gate
 * (`phaseGateFindings`, tested in erase.test.js and, on the tables a real load, reconcile and
 * erase leave in the schema, in loadRun.test.js: a later writer of a warehouse table adds its run
 * there), and the hidden tables and the seen keys are only created through a registered entry
 * (hiddenTables.mts, reconcile.mts). Later parts register their own copies here with
 * `registerCopy` (a stage, an aggregate, `_bf_touched`, a cache, history, saved views, restore
 * points `_bf_removed_<tableId>`, seed copies `_bf_seed_<tableId>` and test data, baselines).
 *
 * ERASING A KEY (`eraseKeys`): the rows with that source key go from the raw table, its rejects
 * go, and the key's hash goes into `_bf_suppressed`, so the next load (also a full one) skips it.
 * ERASING A PERSON (`eraseSubjectIn`): the same for every raw row whose `subjectFields` hold the
 * value, every kept value of a removed or retyped subject column, every reject of a subject field
 * with the value; and the value's hash goes into `_bf_suppressed` too, so a row about the person
 * under another key does not load. RETENTION (`purgeExpiredIn`, at the start of every load): rejects older than
 * STUDIO_WH_REJECT_DAYS go, and so do the seen keys of runs no longer queued or running; the run
 * log keeps STUDIO_WH_RUN_RETENTION_DAYS (the queue store prunes it).
 */

import { createRequire } from 'node:module';

import { isRawTable } from '../../core/dataEngine/dataModel/warehouseWords.mts';
import { subjectSuppressHash, suppressHash } from './rawRows.mts';
import { eraseRestoreKeys, isRestoreTable, restoreSubjectKeys } from '../goLive/restorePointRows.mts';
import { eraseHistoryKeys, eraseHistorySubject, isHistoryTableName, isOwnedHistoryTable } from './modelHistory.mts';
import { eraseFromModels, eraseFromNext, eraseFromParts, eraseSubjectFromModels, isNextTableName, isPartsTableName, modelTableKeys } from './modelCopies.mts';
import { isLivePartName, isWorkPartName } from './monthParts.mts';

const nodeRequire = createRequire(import.meta.url);
const { envInt } = nodeRequire('../../utils/envNumber.mts') as { envInt: (name: string, dflt: number, o?: { min?: number }) => number };
const { bestEffort } = nodeRequire('../../utils/bestEffort') as { bestEffort(where: string, err: unknown): void };

type Obj = Record<string, unknown>;
export type TxRun = (sql: string, params?: unknown[]) => Promise<{ rows: Obj[]; changes: number }>;

export type CopyEntry = {
    /** A short name: 'raw', 'rejects'. */
    name: string;
    /** What registered it, for a person reading the register. */
    owner: string;
    /** Where the copy is: the app's own schema, or the core database. */
    where: 'app_schema' | 'core';
    /** For a copy in the app's schema: whether a table of that schema is (part of) this copy. */
    matches?: (tableName: string, model: unknown) => boolean;
    /** True when the copy can hold personal data. */
    personal: boolean;
    /**
     * How a key is erased from it (a personal copy must have one). A copy in the core database is
     * given the app's id (`appId`, when the caller names it) and erases what it keeps of that app.
     */
    eraseKeys?: (run: TxRun, ctx: { tableId: string; tableKey: string; keys: readonly string[]; appId?: string; model?: unknown }) => Promise<number>;
    /**
     * How a person is erased from it by their value, for a copy that keeps rows without the source
     * key (the test data an app's tests start from, the values a test run kept): the value and the
     * subject fields of the raw table it is erased from. Called besides `eraseKeys`, when a person
     * is erased by value.
     */
    eraseSubject?: (run: TxRun, ctx: { tableId: string; tableKey: string; appId?: string; value: string; fields: readonly string[]; model?: unknown }) => Promise<number>;
    /** How long it is kept: the env value and its default (days), or the reason it is not timed. */
    retention: { env: string; defaultDays: number } | { reason: string };
};

const register = new Map<string, CopyEntry>();

/** Add a copy to the register; each name once. A personal copy without an erase path is refused. */
export function registerCopy(entry: CopyEntry): CopyEntry {
    if (register.has(entry.name)) throw new Error(`The copy "${entry.name}" is registered twice.`);
    if (entry.personal && typeof entry.eraseKeys !== 'function') throw new Error(`The copy "${entry.name}" can hold personal data and has no erase path.`);
    if (entry.where === 'app_schema' && typeof entry.matches !== 'function') throw new Error(`The copy "${entry.name}" is in the app's schema and does not say which tables are its.`);
    register.set(entry.name, Object.freeze(entry));
    return entry;
}

/** Every registered copy. */
export function registeredCopies(): CopyEntry[] {
    return [...register.values()];
}

/** The copy a table of the app's schema belongs to, or null. */
export function copyOfTable(tableName: string, model: unknown): CopyEntry | null {
    for (const c of register.values()) if (c.where === 'app_schema' && c.matches?.(tableName, model)) return c;
    return null;
}

/** Throws unless a registered copy claims the hidden table (hiddenTables.mts asks before it creates one). */
export function assertRegisteredTable(tableName: string): void {
    if (!copyOfTable(tableName, null)) throw new Error(`The table "${tableName}" is no registered copy: register it in the erase register (appStudio/warehouse/erase.mts) first.`);
}

/**
 * THE PHASE GATE: the tables of an app's schema that are warehouse copies (a raw table of the
 * model, or a name starting with `_bf_`) and that no registered entry claims.
 */
export function phaseGateFindings(tableNames: readonly string[], model: unknown): string[] {
    const rawKeys = rawTableKeys(model);
    return tableNames.filter((name) => (name.startsWith('_bf_') || rawKeys.has(name)) && !copyOfTable(name, model));
}

function rawTableKeys(model: unknown): Set<string> {
    const tables = model && typeof model === 'object' && Array.isArray((model as Obj).tables) ? (model as Obj).tables as unknown[] : [];
    return new Set(tables.filter(isRawTable).map((t) => String((t as Obj).key)));
}

const quoteIdent = (name: string): string => `"${name.replace(/"/g, '""')}"`;
/**
 * A list of texts as one parameter: the app engine sends a list as JSON text (normalizeParams),
 * so a statement reads it back with jsonb_array_elements_text.
 */
export const TEXT_LIST = '(SELECT jsonb_array_elements_text(?::jsonb))';

// The copies of the load path.
registerCopy({
    name: 'raw', owner: 'warehouse load runs', where: 'app_schema', personal: true,
    matches: (name, model) => rawTableKeys(model).has(name),
    eraseKeys: async (run, { tableKey, keys }) => (await run(`DELETE FROM ${quoteIdent(tableKey)} WHERE "_bf_key" IN ${TEXT_LIST}`, [keys])).changes,
    retention: { reason: 'Kept while the source has the rows; a reconcile or an erase removes them.' },
});
registerCopy({
    name: 'rejects', owner: 'warehouse load runs', where: 'app_schema', personal: true,
    matches: (name) => name === '_bf_rejects',
    eraseKeys: async (run, { tableId, keys }) => (await run(`DELETE FROM "_bf_rejects" WHERE table_id = ? AND row_key IN ${TEXT_LIST}`, [tableId, keys])).changes,
    retention: { env: 'STUDIO_WH_REJECT_DAYS', defaultDays: 14 },
});
registerCopy({
    name: 'load_state', owner: 'warehouse load runs', where: 'app_schema', personal: false,
    matches: (name) => name === '_bf_load_state',
    retention: { reason: 'One row per source: where its last run stopped (a page and a cursor), never a row of data.' },
});
registerCopy({
    name: 'suppressed', owner: 'warehouse erase', where: 'app_schema', personal: false,
    matches: (name) => name === '_bf_suppressed',
    retention: { reason: 'Hashes of erased keys, and hashes of erased persons\' values keyed with the server\'s key, never a key or a value: kept so an erased person does not come back with a load.' },
});
/**
 * The erase marks: one counter per raw table that every erase of it raises, first thing in the
 * erase's transaction (markErase). A refresh reads them before it fills and again at its swap
 * (refreshRun.mts): an erase in between, which a fill in flight could not see, sends the refresh
 * round again instead of swapping in rows of the erased person.
 */
export const ERASE_MARKS_DDL = `CREATE TABLE IF NOT EXISTS "_bf_erase_marks" (
        table_id TEXT PRIMARY KEY,
        n BIGINT NOT NULL DEFAULT 0,
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )`;
registerCopy({
    name: 'erase_marks', owner: 'warehouse erase', where: 'app_schema', personal: false,
    matches: (name) => name === '_bf_erase_marks',
    retention: { reason: 'One counter per raw table that every erase raises, never a key or a value: a refresh that filled while an erase ran fills again.' },
});
registerCopy({
    name: 'seen_keys', owner: 'warehouse reconcile', where: 'app_schema', personal: true,
    matches: (name) => /^_bf_seen_\d+$/.test(name),
    eraseKeys: async (run, { keys }) => {
        let n = 0;
        for (const name of await seenTables(run)) n += (await run(`DELETE FROM ${quoteIdent(name)} WHERE k IN ${TEXT_LIST}`, [keys])).changes;
        return n;
    },
    retention: { reason: 'The keys one run saw, for its reconcile; dropped when the run ends, and the next load of the app drops those of runs no longer queued or running.' },
});
registerCopy({
    name: 'run_log', owner: 'warehouse queue', where: 'core', personal: false,
    retention: { env: 'STUDIO_WH_RUN_RETENTION_DAYS', defaultDays: 90 },
});
// Cached answers of measure queries: erasing a person drops every answer of the app. The version
// bump after an erase (warehouseService.mts) already puts every answer of the table out of reach,
// so a core database that cannot be reached here does not fail the erase of the rows themselves.
registerCopy({
    name: 'measure_cache', owner: 'measures', where: 'core', personal: true,
    eraseKeys: async (_run, { appId }) => {
        if (!appId) return 0;
        const { measureCacheStore } = nodeRequire('../../stores/studioAppData/measureCache.mts') as typeof import('../../stores/studioAppData/measureCache.mts');
        try {
            await measureCacheStore().forgetApp(appId);
        } catch (err) { bestEffort('appStudio/warehouse/erase:measure_cache', err); }
        return 0;
    },
    retention: { reason: 'An answer lives STUDIO_MEASURE_CACHE_SECONDS or until the data it rests on changes; erasing a person drops every answer of the app.' },
});
// The restore points of the data model (goLive/restorePoints.mts): the values of removed columns
// and tables, kept so a removal can be undone. Registered here, so every erase reaches them.
registerCopy({
    name: 'restore_points', owner: 'data model restore points', where: 'app_schema', personal: true,
    matches: (name) => isRestoreTable(name),
    eraseKeys: (run, { tableId, keys }) => eraseRestoreKeys(run, { tableId, keys }),
    retention: { env: 'STUDIO_APP_RESTORE_POINT_DAYS', defaultDays: 30 },
});

// The copies a model table makes (modelCopies.mts): the table itself, and the one its refresh fills.
// A table stored per month (monthParts.mts) is erased through itself: a DELETE on it reaches every
// part, so its parts belong to its copy (the next table's and a rebuild's to `model_next`).
registerCopy({
    name: 'model', owner: 'warehouse model tables', where: 'app_schema', personal: true,
    matches: (name, model) => modelTableKeys(model).has(name) || isLivePartName(name),
    eraseKeys: (run, ctx) => eraseFromModels(run, ctx),
    eraseSubject: (run, ctx) => eraseSubjectFromModels(run, ctx, subjectMatch, 'live'),
    retention: { reason: 'Rebuilt from its raw tables by every refresh. An erase removes the rows of the erased keys at once, and the rows whose columns carry the person\'s value (by the lineage of the subject fields); a model table whose rows are no rows of one raw table (a group, a union, a window) is emptied, and the erase queues the refresh that fills it again without the person. A picture in time of rows of one raw table loses only the person\'s rows of every period; any other picture is emptied and its past periods are lost.' },
});
registerCopy({
    name: 'model_next', owner: 'warehouse model tables', where: 'app_schema', personal: true,
    matches: (name) => isNextTableName(name) || isWorkPartName(name),
    eraseKeys: (run, ctx) => eraseFromNext(run, ctx),
    eraseSubject: (run, ctx) => eraseSubjectFromModels(run, ctx, subjectMatch, 'next'),
    retention: { reason: 'Lives while a refresh fills it, and becomes the model table at the swap (or is dropped when the refresh fails). Erased like the model table: by key, by the person\'s value, and emptied when its rows are no rows of one raw table.' },
});
registerCopy({
    name: 'model_parts', owner: 'warehouse model tables (refreshParts.mts)', where: 'app_schema', personal: true,
    matches: (name) => isPartsTableName(name),
    eraseKeys: (run, ctx) => eraseFromParts(run, ctx),
    retention: { reason: 'One row per source row of a model table refreshed in parts: its id and the keyed digest of the key it belongs to, never a value. Rebuilt by every whole refresh; an erase takes the erased keys\' rows out at once.' },
});
registerCopy({
    name: 'model_history', owner: 'warehouse model tables (modelHistory.mts)', where: 'app_schema', personal: true,
    // Only a history table of a model table of the app: one the model no longer owns has no erase path, and fails the phase gate.
    matches: (name, model) => isHistoryTableName(name) && (model == null || isOwnedHistoryTable(name, model)),
    eraseKeys: (run, ctx) => eraseHistoryKeys(run, ctx),
    eraseSubject: (run, ctx) => eraseHistorySubject(run, ctx, subjectMatch),
    retention: { reason: 'The past values of a table of things with history, one row per thing per period: kept while the model table keeps history, removed when history is switched off or the model table goes. An erase by key empties the history of every model table that reads the raw table (its rows carry no source key), an erase by value removes the rows that carry the value, whatever the history setting says now.' },
});
registerCopy({
    name: 'refresh_state', owner: 'warehouse model tables (refreshParts.mts)', where: 'app_schema', personal: false,
    matches: (name) => name === '_bf_refresh_state',
    retention: { reason: 'One row per model table: how far its last refresh read each raw table (a run number), a digest of its steps and its row count, never a key or a value.' },
});

/** Rejects are kept this many days (0: until erased). */
export function rejectDays(): number {
    return envInt('STUDIO_WH_REJECT_DAYS', 14, { min: 0 });
}

/**
 * Raise the erase mark of raw table `tableId`. First in an erase's transaction, before any copy is
 * touched: the swap of a refresh takes the marks before the model table too, so neither waits for a
 * table the other holds.
 */
async function markErase(run: TxRun, tableId: string): Promise<void> {
    await run(ERASE_MARKS_DDL);
    await run('INSERT INTO "_bf_erase_marks" (table_id, n) VALUES (?, 1) ON CONFLICT (table_id) DO UPDATE SET n = "_bf_erase_marks".n + 1, updated_at = NOW()', [tableId]);
}

/**
 * The sum of the erase marks of `tableIds`. With `lock` (the swap of a refresh) it first waits for
 * every erase in flight to commit, and keeps a new one waiting until the caller's transaction ends.
 */
export async function eraseMarksOf(run: TxRun, tableIds: readonly string[], o: { lock?: boolean } = {}): Promise<number> {
    await run(ERASE_MARKS_DDL);
    if (o.lock) await run('LOCK TABLE "_bf_erase_marks" IN SHARE MODE');
    const { rows } = await run(`SELECT COALESCE(SUM(n), 0) AS n FROM "_bf_erase_marks" WHERE table_id IN ${TEXT_LIST}`, [tableIds]);
    return Number(rows[0]?.n ?? 0);
}

/**
 * Erase keys of one raw table from every registered copy in the app's schema, and suppress them
 * so no later load brings them back. `run` is a statement runner inside one app transaction; the
 * table's erase mark goes up first.
 */
export async function eraseKeysIn(run: TxRun, table: { id: string; key: string; appId?: string; model?: unknown }, keys: readonly string[], subject?: { value: string; fields: readonly string[] }): Promise<{ rows: number; rejects: number; other: number }> {
    const unique = [...new Set(keys.filter((k) => typeof k === 'string' && k))];
    const value = subject && typeof subject.value === 'string' && subject.value.trim() ? subject : null;
    if (!unique.length && !value) return { rows: 0, rejects: 0, other: 0 };
    await markErase(run, table.id);
    const counts = { rows: 0, rejects: 0, other: 0 };
    const where = { tableId: table.id, tableKey: table.key, ...(table.appId ? { appId: table.appId } : {}), ...(table.model !== undefined ? { model: table.model } : {}) };
    // A copy in the core database erases per app: only when the caller names the app.
    for (const copy of [...register.values()].filter((c) => c.where === 'app_schema' || table.appId)) {
        await eraseFromCopy(run, copy, { ...where, keys: unique }, value, counts);
    }
    const { rows, rejects, other } = counts;
    if (!unique.length) return { rows, rejects, other };
    await run(
        'INSERT INTO "_bf_suppressed" (table_id, key_hash) SELECT ?, h FROM jsonb_array_elements_text(?::jsonb) AS h ON CONFLICT DO NOTHING',
        [table.id, unique.map((k) => suppressHash(table.id, k))],
    );
    return { rows, rejects, other };
}

/** One copy: its keys, and (a copy without the source key) the person by their value. */
async function eraseFromCopy(run: TxRun, copy: CopyEntry, ctx: { tableId: string; tableKey: string; appId?: string; keys: readonly string[]; model?: unknown }, value: { value: string; fields: readonly string[] } | null, counts: { rows: number; rejects: number; other: number }): Promise<void> {
    if (copy.eraseKeys && ctx.keys.length) {
        const n = await copy.eraseKeys(run, ctx);
        if (copy.name === 'raw') counts.rows += n; else if (copy.name === 'rejects') counts.rejects += n; else counts.other += n;
    }
    if (copy.eraseSubject && value) {
        const { keys: _keys, ...where } = ctx;
        counts.other += await copy.eraseSubject(run, { ...where, value: value.value, fields: value.fields });
    }
}

/**
 * How a person's value is compared with a personal column, here and in the kept rows of a removed
 * table (goLive/restoreErase.mts): as a whole, both sides trimmed the same way (`btrim`). An e-mail
 * address (the value holds "@") is found without regard to case, "Sanne@…" is "sanne@…"; any other
 * value matches exactly, so a customer number "ab12" never erases "AB12". `column` is the SQL of the
 * column's text; the value is its one parameter.
 */
export function subjectMatch(column: string, value: string): string {
    return value.includes('@') ? `lower(btrim(${column})) = lower(btrim(?))` : `btrim(${column}) = btrim(?)`;
}

/**
 * The keys of the raw rows of a table whose subject fields hold `value` (an e-mail address, a
 * customer number): what `eraseSubject` erases, by `subjectMatch`.
 */
export async function subjectKeysIn(run: TxRun, table: { key: string; subjectFields?: unknown }, value: string): Promise<string[]> {
    const fields = Array.isArray(table.subjectFields) ? table.subjectFields.filter((f): f is string => typeof f === 'string') : [];
    if (!fields.length || !value) return [];
    const where = fields.map((f) => subjectMatch(`${quoteIdent(f)}::text`, value)).join(' OR ');
    const { rows } = await run(`SELECT "_bf_key" AS k FROM ${quoteIdent(table.key)} WHERE ${where} LIMIT 100000`, fields.map(() => value));
    return rows.map((r) => String(r.k));
}

/** The restore points of a table with the ids of the fields in them that named a person. */
export type SubjectPoint = { pointId: string; fieldIds: readonly string[] };

/**
 * The keys of every row of a raw table an erase of the person `value` reaches: its live rows by
 * their subject fields, and the kept rows of a removed or retyped subject column in `points`. What
 * `eraseSubjectIn` erases, and what an erasure request previews.
 */
export async function subjectKeysOf(run: TxRun, table: { id: string; key: string; subjectFields?: unknown }, value: string, points: readonly SubjectPoint[] = []): Promise<string[]> {
    return [...new Set([
        ...await subjectKeysIn(run, table, value),
        ...await restoreSubjectKeys(run, table.id, points, value, (column) => subjectMatch(column, value)),
    ])];
}

/**
 * Erase a person from a raw table: every copy of the rows whose subject fields hold `value` (live
 * rows, the kept values of a removed or retyped subject column in `points`, and every reject whose
 * subject field holds it), and suppress both their keys and the value itself, so a later row about
 * the person under another key is not loaded either (bulkWriteGuard.mts). Answers the counts.
 */
export async function eraseSubjectIn(
    run: TxRun, table: { id: string; key: string; subjectFields?: unknown; appId?: string; model?: unknown }, value: string, points: readonly SubjectPoint[] = [],
    subject?: { value: string; fields: readonly string[] },
): Promise<{ keys: number; rows: number; rejects: number; other: number }> {
    const fields = Array.isArray(table.subjectFields) ? table.subjectFields.filter((f): f is string => typeof f === 'string') : [];
    // A table whose subject column was removed still erases through its restore points' marked fields.
    if ((!fields.length && !points.some((p) => p.fieldIds.length)) || !value) return { keys: 0, rows: 0, rejects: 0, other: 0 };
    const keys = await subjectKeysOf(run, table, value, points);
    // `subject`: the registered copies without the source key (test data, kept reports) erase the person by value.
    const erased = await eraseKeysIn(run, table, keys, subject);
    const hash = subjectSuppressHash(table.id, value);
    // A reject of the person's row on any field (found by the keyed hash of the row's subject values),
    // and one whose own subject cell holds the value.
    const where = ['subject_hashes @> ?::jsonb', ...(fields.length ? [`(field IN ${TEXT_LIST} AND (${fields.map(() => subjectMatch('cell_text', value)).join(' OR ')}))`] : [])].join(' OR ');
    const params = [table.id, JSON.stringify([hash]), ...(fields.length ? [fields, ...fields.map(() => value)] : [])];
    const rejects = (await run(`DELETE FROM "_bf_rejects" WHERE table_id = ? AND (${where})`, params)).changes;
    await run('INSERT INTO "_bf_suppressed" (table_id, key_hash) VALUES (?, ?) ON CONFLICT DO NOTHING', [table.id, hash]);
    return { keys: keys.length, rows: erased.rows, rejects: erased.rejects + rejects, other: erased.other };
}

/** The tables of seen keys in the app's schema (reconcile.mts makes them). */
async function seenTables(run: TxRun): Promise<string[]> {
    const { rows } = await run(`SELECT c.relname AS name FROM pg_catalog.pg_class c WHERE c.relkind = 'r' AND c.relnamespace = (SELECT oid FROM pg_catalog.pg_namespace WHERE nspname = current_schema()) AND c.relname LIKE '\\_bf\\_seen\\_%'`);
    return rows.map((r) => String(r.name)).filter((n) => /^_bf_seen_\d+$/.test(n));
}

/**
 * Rejects past their retention go; answers how many. With `liveRuns` (the ids of the app's jobs
 * still queued or running), the seen keys of every other run go too: a run that failed, or that the
 * queue ended (too many attempts, too long), leaves none behind.
 */
export async function purgeExpiredIn(run: TxRun, days = rejectDays(), liveRuns?: ReadonlySet<string>): Promise<number> {
    if (liveRuns) {
        for (const name of await seenTables(run)) {
            if (!liveRuns.has(name.slice('_bf_seen_'.length))) await run(`DROP TABLE IF EXISTS ${quoteIdent(name)}`);
        }
    }
    if (days <= 0) return 0;
    return (await run(`DELETE FROM "_bf_rejects" WHERE created_at < NOW() - (? || ' days')::interval`, [String(days)])).changes;
}
