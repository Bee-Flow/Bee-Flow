/**
 * The swap of a model table: the table a refresh filled next to the live one (`_bf_next_<tableId>`)
 * takes the live one's place in one transaction, so a reader sees the old rows or the new rows and
 * never a half-filled table.
 *
 *   nextTableDdl(table)        the next table: the system columns and the model table's fields, its
 *                              primary key under a name of its own (`pk_next_<tableId>`)
 *   nextIndexDdl(table)        the indexes a refresh makes on it under names of their own (`…_next`):
 *                              the list order, a unique index per declared key (`table.keys`), so
 *                              rows that repeat a key fail the refresh before the swap, and the
 *                              declared indexes (`indexed` fields, `table.indexes`: modelIndexes.mts)
 *                              and the learned ones (speedLearn.mts, `ixl_…`, partial when learned so),
 *                              all built before the swap so it stays one rename. The live
 *                              table's indexes are named after the table id too (ddl.js) and
 *                              `IF NOT EXISTS` would skip a name that is taken, so the names move only
 *                              at the swap.
 *   THE HOOK BEFORE THE SWAP   registerBeforeSwap: functions that lay the candidate next to the live
 *                              table and may hold the swap (the old table stays, the run ends with the
 *                              reason). Empty in this release; a later part compares a changed recipe here.
 *   swapIn(run, table, live)   in one transaction under `SET LOCAL lock_timeout`
 *                              (STUDIO_WH_SWAP_LOCK_TIMEOUT_MS, 2000): the live table is renamed away,
 *                              the next one takes its name, the old one is dropped, and the constraint
 *                              and index names move to the live names (a declared index by what the
 *                              next table holds, so a definition that changed while a held refresh
 *                              waited leaves no `…_next` name behind). Refused when the next table
 *                              has a column the live one has not (the data model changed while it
 *                              refreshed): the old table stays.
 * The caller retries a swap that could not get its lock (STUDIO_WH_SWAP_ATTEMPTS, 5) with a growing
 * wait (refreshRun.mts).
 *
 * STORED PER MONTH (monthParts.mts). The next table of a table stored per month is partitioned by its
 * date too (`nextTableDdl(table, true)`), with no primary key, because Postgres keeps none across
 * parts: the row id gets a plain index under the key's name (`pk_next_<tableId>`), and so does a
 * declared key without the date; the refresh checks both itself. At the swap that index takes the
 * live name and the parts take their live names (`_bf_m_<tableId>_<YYYYMM>`, renameLiveParts). Which
 * shape the next table ends in is decided after the fill (refreshFill.mts, settleNext).
 */

import { createRequire } from 'node:module';

import { nextTableName, oldTableName } from '../../core/dataEngine/dataModel/warehouseWords.mts';
import { pictureOf } from '../../core/dataEngine/recipeSteps/picture.mts';
import { declaredModelIndexes, keyName, pkName, pkNextName, recentName } from './modelIndexes.mts';
import { appendPicture } from './modelPicture.mts';
import { columnsDdl, monthFieldOf, monthlyBy, monthlyTableSql, renameLiveParts, type MonthField } from './monthParts.mts';

const nodeRequire = createRequire(import.meta.url);
const { envInt } = nodeRequire('../../utils/envNumber.mts') as { envInt: (name: string, dflt: number, o?: { min?: number }) => number };

type Obj = Record<string, unknown>;
export type Run = (sql: string, params?: unknown[]) => Promise<{ rows: Obj[]; changes: number }>;
export type SwapTable = {
    id: string; key: string; fields: Array<{ key: string; type: string; subtype?: string; number?: Record<string, unknown> }>; keys?: string[][];
    /**
     * The declared indexes (modelIndexes.mts declaredModelIndexes) and the learned ones
     * (speedLearn.mts learnedIndexesOf): their live names, columns and, for a partial learned one,
     * its condition (from a closed vocabulary: a column is empty or not).
     */
    indexes?: Array<{ name: string; columns: string[]; where?: string | null }>;
    /** A picture in time: the next table is laid into the live one, not swapped for it (modelPicture.mts). */
    picture?: true;
    /** The date it is stored per month by once it is large enough (monthParts.mts). */
    months?: MonthField;
};

const qi = (name: string): string => `"${name.replace(/"/g, '""')}"`;
const isObject = (v: unknown): v is Obj => v !== null && typeof v === 'object' && !Array.isArray(v);

/** A model table as the swap knows it: its id, key, fields, declared keys and declared indexes. */
export function swapTableOf(t: Obj): SwapTable {
    const fields = (Array.isArray(t.fields) ? t.fields.filter(isObject) : []).map((f) => ({
        key: String(f.key), type: String(f.type),
        ...(typeof f.subtype === 'string' ? { subtype: f.subtype } : {}),
        ...(isObject(f.number) ? { number: f.number } : {}),
    }));
    const keys = Array.isArray(t.keys) ? t.keys.filter(Array.isArray).map((k) => k.map(String)) : [];
    const indexes = declaredModelIndexes(t).map((ix) => ({ name: ix.name, columns: ix.columns }));
    const months = monthFieldOf(t);
    return { id: String(t.id), key: String(t.key), fields, keys, ...(indexes.length ? { indexes } : {}), ...(pictureOf(t) ? { picture: true as const } : {}), ...(months ? { months } : {}) };
}

export function swapLockTimeoutMs(): number {
    return envInt('STUDIO_WH_SWAP_LOCK_TIMEOUT_MS', 2000, { min: 0 });
}

export function swapAttempts(): number {
    return Math.max(1, envInt('STUDIO_WH_SWAP_ATTEMPTS', 5, { min: 1 }));
}

const NEXT = '_next';
const pkNext = pkNextName;
const pkLive = pkName;
const recentNext = (id: string): string => `${recentName(id)}${NEXT}`;
const recentLive = recentName;
const keyNext = (id: string, i: number): string => `${keyName(id, i)}${NEXT}`;
const keyLive = keyName;
/** The prefixes of a declared index's name (linkedFields.js tableIndexName) and of a learned one (speedLearn.mts). */
const DECLARED_PREFIX = 'ixd_';
const LEARNED_PREFIX = 'ixl_';
const isBuiltByName = (name: string): boolean => name.startsWith(DECLARED_PREFIX) || name.startsWith(LEARNED_PREFIX);

/**
 * The next table of a model table (dropped first: a failed refresh may have left one); stored per
 * month (monthParts.mts) when `monthly`, then without a primary key: Postgres keeps none across parts.
 */
export function nextTableDdl(table: SwapTable, monthly = false): string[] {
    const name = nextTableName(table.id);
    const drops = [`DROP TABLE IF EXISTS ${qi(name)}`, `DROP TABLE IF EXISTS ${qi(oldTableName(table.id))}`];
    if (monthly && table.months) return [...drops, ...monthlyTableSql(table, name, 'next', table.months)];
    return [...drops, `CREATE TABLE ${qi(name)} (${[...columnsDdl(table), `CONSTRAINT ${qi(pkNext(table.id))} PRIMARY KEY ("id")`].join(', ')})`];
}

/**
 * The indexes of the next table, under their own names. Stored per month, the row id has a plain
 * index under its key's name, and so has a declared key without the date: the refresh checks both
 * (monthParts.mts assertKeysUnique).
 */
export function nextIndexDdl(table: SwapTable, monthly = false): string[] {
    const name = qi(nextTableName(table.id));
    const out = [`CREATE INDEX ${qi(recentNext(table.id))} ON ${name} ("created_at" DESC, "id" DESC)`];
    const by = monthly ? table.months?.key : undefined;
    if (by) out.push(`CREATE INDEX ${qi(pkNext(table.id))} ON ${name} ("id")`);
    (table.keys ?? []).forEach((k, i) => out.push(`CREATE ${by && !k.includes(by) ? '' : 'UNIQUE '}INDEX ${qi(keyNext(table.id, i))} ON ${name} (${k.map(qi).join(', ')})`));
    for (const ix of table.indexes ?? []) {
        if (!isBuiltByName(ix.name) || !ix.columns.length) continue;
        const where = ix.name.startsWith(LEARNED_PREFIX) && ix.where ? ` WHERE ${ix.where}` : '';
        out.push(`CREATE INDEX ${qi(`${ix.name}${NEXT}`)} ON ${name} (${ix.columns.map(qi).join(', ')})${where}`);
    }
    return out;
}

// ── The hook before the swap ────────────────────────────────────────────────

/** What a hook may look at: the candidate next to the live table, the model table's definition and the app. */
export type SwapCandidate = {
    appId: string; table: SwapTable; nextTable: string; rows: number; run: Run;
    /** The model table's definition (its recipe, its fields) and the app's owner and organisation, for a hook that compares. */
    def?: Record<string, unknown>; app?: { id: string; userId: string; organizationId?: string | null };
    /** What started the refresh (the job's trigger), for a hook that treats the owner's published change apart. */
    trigger?: string | null;
};
/**
 * A hold ends the run with its reason. `keep`: the next table stays and waits for its owner, as the rows
 * of a failing "block" check do (refreshRun.mts); without it the next table is dropped. `note`: a verdict
 * that lets the rows through and says something (counts only) in the run.
 */
export type SwapVerdict = { hold: false; note?: string } | { hold: true; reason: string; keep?: boolean };
export type BeforeSwapHook = { name: string; owner: string; check: (candidate: SwapCandidate) => Promise<SwapVerdict> };

const hooks = new Map<string, BeforeSwapHook>();

export function registerBeforeSwap(hook: BeforeSwapHook): void {
    if (hooks.has(hook.name)) throw new Error(`The hook before the swap "${hook.name}" is registered twice.`);
    hooks.set(hook.name, Object.freeze(hook));
}

/** For tests: forget a hook a test registered. */
export function _unregisterBeforeSwap(name: string): void {
    hooks.delete(name);
}

/** Ask every hook; the first that holds the swap answers its reason. */
export async function beforeSwap(candidate: SwapCandidate): Promise<SwapVerdict> {
    const notes: string[] = [];
    for (const hook of hooks.values()) {
        const verdict = await hook.check(candidate);
        if (verdict.hold) return verdict;
        if (verdict.note) notes.push(verdict.note);
    }
    return notes.length ? { hold: false, note: notes.join(' ') } : { hold: false };
}

// ── The swap ────────────────────────────────────────────────────────────────

async function columnsOf(run: Run, name: string): Promise<string[]> {
    const { rows } = await run(
        `SELECT a.attname AS name FROM pg_catalog.pg_attribute a WHERE a.attrelid = to_regclass(?) AND a.attnum > 0 AND NOT a.attisdropped ORDER BY a.attname`,
        [qi(name)],
    );
    return rows.map((r) => String(r.name));
}

async function exists(run: Run, name: string): Promise<boolean> {
    const { rows } = await run('SELECT to_regclass(?) IS NOT NULL AS present', [qi(name)]);
    return rows[0]?.present === true;
}

/** `rows`: the rows the live table holds after it, when that is not the next table's (a picture in time). */
export type SwapOutcome = { swapped: true; rows?: number } | { swapped: false; reason: 'changed' };

/**
 * The swap itself, in the caller's transaction (see the header). A lock that is not free within
 * the time-out throws Postgres' lock error (55P03); the caller retries.
 */
export async function swapIn(run: Run, table: SwapTable): Promise<SwapOutcome> {
    const next = nextTableName(table.id);
    await run(`SET LOCAL lock_timeout = ${Math.max(0, Math.floor(swapLockTimeoutMs()))}`);
    if (table.picture && await exists(run, table.key)) return appendPicture(run, table);
    if (await exists(run, table.key)) {
        await run(`LOCK TABLE ${qi(table.key)} IN ACCESS EXCLUSIVE MODE`);
        // Every column the refresh filled is one the live table has (a column the data model kept
        // when a field was removed may be left behind: its values come from the raw table again).
        const [live, cand] = [new Set(await columnsOf(run, table.key)), await columnsOf(run, next)];
        if (cand.some((c) => !live.has(c))) return { swapped: false, reason: 'changed' };
        await run(`ALTER TABLE ${qi(table.key)} RENAME TO ${qi(oldTableName(table.id))}`);
        await run(`ALTER TABLE ${qi(next)} RENAME TO ${qi(table.key)}`);
        await run(`DROP TABLE ${qi(oldTableName(table.id))}`);
    } else {
        await run(`ALTER TABLE ${qi(next)} RENAME TO ${qi(table.key)}`);
    }
    if (await monthlyBy(run, table.key)) {
        await run(`ALTER INDEX ${qi(pkNext(table.id))} RENAME TO ${qi(pkLive(table.id))}`);
        await renameLiveParts(run, table);
    } else await run(`ALTER TABLE ${qi(table.key)} RENAME CONSTRAINT ${qi(pkNext(table.id))} TO ${qi(pkLive(table.id))}`);
    await run(`ALTER INDEX ${qi(recentNext(table.id))} RENAME TO ${qi(recentLive(table.id))}`);
    for (let i = 0; i < (table.keys ?? []).length; i++) await run(`ALTER INDEX ${qi(keyNext(table.id, i))} RENAME TO ${qi(keyLive(table.id, i))}`);
    await renameDeclared(run, table.key);
    return { swapped: true };
}

/** The declared indexes the next table brought, under their live names (the old table and its indexes are gone). */
async function renameDeclared(run: Run, tableKey: string): Promise<void> {
    const { rows } = await run(
        'SELECT c.relname AS name FROM pg_catalog.pg_index i JOIN pg_catalog.pg_class c ON c.oid = i.indexrelid WHERE i.indrelid = to_regclass(?)',
        [qi(tableKey)],
    );
    for (const name of rows.map((r) => String(r.name))) {
        if (isBuiltByName(name) && name.endsWith(NEXT)) await run(`ALTER INDEX ${qi(name)} RENAME TO ${qi(name.slice(0, -NEXT.length))}`);
    }
}

/** True for Postgres' "could not get the lock in time" (a reader held it). */
export function isLockTimeout(err: unknown): boolean {
    const e = err as { code?: unknown; cause?: { code?: unknown }; message?: unknown };
    return e?.code === '55P03' || e?.cause?.code === '55P03' || /lock timeout|could not obtain lock/i.test(String(e?.message ?? ''));
}
