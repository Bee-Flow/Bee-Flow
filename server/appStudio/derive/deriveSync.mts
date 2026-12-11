/**
 * DERIVED VALUES KEPT CURRENT ON EVERY WRITE. A table's rule sets (deriveShape.mts ruleSetsOf:
 * `table.derive` for fields of the row, `table.deriveDetails` for a details table) run on every
 * create and update of the table's rows that touches a field they read, whoever writes: the
 * record API (forms, the app's screens), steps and automations, connector syncs, keyed upserts.
 * The write paths call this module (actionExecutor/records.js writeRecord and writeRecordBatch,
 * upsertByKey.mts, replaceRecords.mts, transactionStep.mts, bulkRecords.mts) through its feature
 * name, so the write layer never imports the rules.
 *
 *   const handle = openWriteDerive({ app, model, table });
 *   try {
 *       const { values, after } = await handle.run(entries);   // before the write
 *       …write values…
 *       await after(ids);                                      // after it: the details rows
 *   } finally { handle.close(); }
 *
 * WHEN A ROW IS DERIVED. A create or update whose values name a field a set reads (its `sources`)
 * runs that set for the row; a write that names none leaves the row's derived values alone, so a
 * write that sets a derived field by hand (and no source) keeps it. An onlyOnWrite rule (the new
 * field of a switched field change) fills its target only for a write that names that rule's own
 * source, so a write that runs the set for another rule keeps what it gives that target. An update reads the stored
 * row first (the fields the rules read), so a rule that reads two fields sees both.
 *
 * WHAT IT WRITES. The fields set's targets join the write itself (one statement, record triggers
 * see them). A details set's values are written once the row exists (`after`): one row of the
 * details table per row, by an upsert on its link field (deriveDetails.mts).
 *
 * WHAT NEVER STOPS A WRITE. A rule that fails on a row leaves its target empty (deriveCompile.mts).
 * A code rule that gets no sandbox slot within STUDIO_DERIVE_SYNC_SLOT_WAIT_MS (default 2 s, the
 * write is waited on) leaves the targets as they were and MARKS THE TABLE STALE: the stale pass
 * (deriveStalePass.mts) runs the rules over the table in the background. Rules that cannot be
 * opened at all (a model saved before a check existed) are logged and marked the same way.
 *
 * NESTING. A link rule adds rows to another table and a details set writes one; those writes run
 * that table's rules in turn, up to STUDIO_DERIVE_SYNC_DEPTH levels deep (default 2): a deeper
 * write is not derived and its table is marked stale.
 *
 * The mailbox file import derives the fields of its rows itself (mailboxFileImportRows.mts) and
 * writes with `derive: 'details'` (only the details sets run), so nothing runs twice. A write
 * with `derive: false` derives nothing (a backfill writing what it derived, a test's seed).
 */

import { AsyncLocalStorage } from 'node:async_hooks';
import { createRequire } from 'node:module';
import { envInt } from '../../utils/envNumber.mts';
import type { DeriveSessionOpts } from './deriveSession.mts';
import { readRows, storedFields, type RowSnapshot, type RowsDeps } from './deriveRows.mts';
import { storedValue } from './deriveCast.mts';
import { isOnlyOnWrite, ruleSetsOf, rulesOf, type DeriveField, type DeriveTable, type ExprRule, type Obj } from './deriveShape.mts';
import type { DetailsTarget } from './deriveDetails.mts';
import { writeDetails, type DetailsRow, type DetailsWriteDeps } from './deriveDetailsWrite.mts';
import { openRuleSets, type OpenedSet, type RuleSetsRun } from './deriveSets.mts';

const nodeRequire = createRequire(import.meta.url);
const log = nodeRequire('../../telemetry/log') as { warn: (m: string) => void };

/** STUDIO_DERIVE_SYNC_SLOT_WAIT_MS: how long a write waits for a sandbox slot for its code rules. */
export const DEFAULT_SYNC_SLOT_WAIT_MS = 2000;
/** STUDIO_DERIVE_SYNC_DEPTH: how many levels of writes the rules of one write may cause (0: writes rules make are not derived; a user's write always is). */
export const DEFAULT_SYNC_DEPTH = 2;
export const STALE_SYNC = 'sync';

type App = { id: string; userId: string; organizationId?: string | null };
type Model = { tables?: unknown[]; connectors?: unknown };
export type WriteCtx = { app: App; model: Model; table: DeriveTable };

export type SyncDeps = RowsDeps & {
    session?: DeriveSessionOpts['deps'];
    details?: DetailsWriteDeps;
    markStale?: (appId: string, tableId: string, reason: string) => Promise<void>;
    /** Only the details sets: the values already hold what the fields set makes of them (the mailbox import). */
    detailsOnly?: boolean;
};

/** One row of a write: the values it writes, and (an update) the row as stored. */
export type WriteEntry = { values: Obj; stored?: Obj | null };

export type WriteDerived = {
    /** Per entry: the values to write, the fields set's targets added for a row it derived. */
    values: Obj[];
    /** After the write, with each entry's row id (null: not written): the details rows. */
    after: (ids: Array<string | null | undefined>) => Promise<void>;
};

export type WriteDeriveHandle = {
    /** False when the table has no rules to run here: `run` hands the values back. */
    active: boolean;
    /** The stored fields the rules read, and the fields set's targets: what an update reads first. */
    columns: DeriveField[];
    /** The fields of the row itself the rules write (the fields set's targets). */
    targets: string[];
    /** True when `values` name a field a rule set reads. */
    touches: (values: Obj) => boolean;
    run: (entries: WriteEntry[]) => Promise<WriteDerived>;
    close: () => void;
};

const depth = new AsyncLocalStorage<number>();

/** Run `fn` as a write `level` levels down from a user's write (tests). */
export function _atDeriveDepthForTests<T>(level: number, fn: () => T): T {
    return depth.run(level, fn);
}
const NOTHING_AFTER = async (): Promise<void> => {};

const IDLE: WriteDeriveHandle = Object.freeze({
    active: false, columns: [], targets: [], touches: () => false, close: () => {},
    run: async (entries: WriteEntry[]) => ({ values: entries.map((e) => e.values), after: NOTHING_AFTER }),
});

/** True when the table has rule sets (a cheap test a write path asks before anything is loaded). */
export function hasWriteDerive(table: { derive?: unknown; deriveDetails?: unknown } | null | undefined): boolean {
    return ruleSetsOf(table).length > 0;
}

function markStaleOf(deps: SyncDeps): NonNullable<SyncDeps['markStale']> {
    return deps.markStale || ((appId, tableId, reason) => {
        const { tableJobStore } = nodeRequire('../../stores/studioAppData/tableJobs.mts') as typeof import('../../stores/studioAppData/tableJobs.mts');
        return tableJobStore().markStale(appId, tableId, reason);
    });
}

/** Mark the table stale, best effort: a mark that cannot be written is logged, the write goes on. */
export async function markTableStale(ctx: Pick<WriteCtx, 'app' | 'table'>, deps: SyncDeps = {}): Promise<void> {
    try { await markStaleOf(deps)(ctx.app.id, ctx.table.id, STALE_SYNC); } catch (e) {
        log.warn(`[derive] could not mark ${ctx.app.id}/${ctx.table.id} stale: ${String((e as Error)?.message || e).slice(0, 200)}`);
    }
}

/** Open the rule sets of one write. Never throws: rules that cannot be opened answer null. */
function openSets(ctx: WriteCtx, deps: SyncDeps): RuleSetsRun | null {
    try {
        return openRuleSets(ctx, { codeSlotWaitMs: envInt('STUDIO_DERIVE_SYNC_SLOT_WAIT_MS', DEFAULT_SYNC_SLOT_WAIT_MS, { min: 0 }), deps: deps.session });
    } catch (e) {
        log.warn(`[derive] the rules of ${ctx.app.id}/${ctx.table.id} could not be opened for a write: ${String((e as Error)?.message || e).slice(0, 200)}`);
        return null;
    }
}

const keysOf = (values: Obj): string[] => Object.keys(values);
const pickPresent = (row: Obj, keys: string[]): Obj => Object.fromEntries(keys.filter((k) => Object.hasOwn(row, k)).map((k) => [k, row[k]]));

/** A stored row in the form a rule reads (deriveCast.mts storedValue), the fields of `table` only. */
function readable(table: DeriveTable, stored: Obj | null | undefined): Obj {
    if (!stored) return {};
    const out: Obj = {};
    for (const field of table.fields || []) if (Object.hasOwn(stored, field.key)) out[field.key] = storedValue(stored[field.key], field.type);
    return out;
}

type Pending = { opened: OpenedSet; rows: Array<{ at: number; values: Obj }> };

/** Run the sets over the entries: the fields set into the values, the details sets kept for `after`. */
async function runSets(ctx: WriteCtx, sets: OpenedSet[], entries: WriteEntry[], deps: SyncDeps): Promise<WriteDerived> {
    const values = entries.map((e) => ({ ...e.values }));
    const base = entries.map((e, i) => ({ ...readable(ctx.table, e.stored), ...values[i] }));
    const touched = entries.map((e) => new Set(keysOf(e.values)));
    const pending: Pending[] = [];
    let failed = false;
    const level = (depth.getStore() ?? 0) + 1;
    // An onlyOnWrite rule fills its target only for a write that names its source (deriveShape.mts ExprRule).
    const onlyOnWrite = rulesOf(ctx.table).filter(isOnlyOnWrite).map((r) => ({ target: (r as ExprRule).target, source: (r as ExprRule).expr.trim() }));
    const keptOf = (i: number): Set<string> => new Set(onlyOnWrite.filter((r) => !Object.hasOwn(entries[i].values, r.source)).map((r) => r.target));
    for (const opened of sets) {
        const { session } = opened;
        const picked = entries.map((_e, i) => i).filter((i) => session.sources.some((k) => touched[i].has(k)));
        if (!picked.length) continue;
        const out = await depth.run(level, () => session.apply(picked.map((i) => base[i])));
        if (out.failedRules.length) failed = true;
        picked.forEach((i, j) => {
            const kept = opened.details ? new Set<string>() : keptOf(i);
            const row = kept.size ? { ...out.rows[j], ...pickPresent(base[i], [...kept]) } : out.rows[j];
            if (opened.details) return;
            Object.assign(values[i], pickPresent(row, session.targets.filter((t) => !kept.has(t))));
            base[i] = row;
            // A details set that reads what this set made runs for the row too.
            for (const t of session.targets) touched[i].add(t);
        });
        if (opened.details) pending.push({ opened, rows: picked.map((i, j) => ({ at: i, values: pickPresent(out.rows[j], session.targets) })) });
    }
    if (failed) await markTableStale(ctx, deps);
    // The write itself is done by then: a details table that refuses its rows is logged and marked, never the write's failure.
    const after = pending.length ? async (ids: Array<string | null | undefined>) => {
        for (const p of pending) {
            const rows: DetailsRow[] = p.rows.filter((r) => typeof ids[r.at] === 'string' && ids[r.at]).map((r) => ({ id: String(ids[r.at]), values: r.values }));
            try {
                await depth.run(level, () => writeDetails(ctx, p.opened.details as DetailsTarget, rows, { targets: p.opened.session.targets, deps: deps.details }));
            } catch (e) {
                // The store's words can quote a value of the row: only the kind of failure is logged.
                const failure = e as { code?: unknown; status?: unknown } | null;
                log.warn(`[derive] the details of ${ctx.app.id}/${ctx.table.id} could not be written (${String(failure?.code || failure?.status || 'error')})`);
                await markTableStale(ctx, deps);
            }
        }
    } : NOTHING_AFTER;
    return { values, after };
}

/** The rule sets of `ctx.table` for one write (a request, a step, a batch). Close it when done. */
export function openWriteDerive(ctx: WriteCtx, deps: SyncDeps = {}): WriteDeriveHandle {
    if (!hasWriteDerive(ctx.table)) return IDLE;
    // A write by a user or an API call (level 0) is always derived: the limit counts only writes rules make.
    const level = depth.getStore() ?? 0;
    const tooDeep = level > 0 && level >= envInt('STUDIO_DERIVE_SYNC_DEPTH', DEFAULT_SYNC_DEPTH, { min: 0 });
    const run = tooDeep ? null : openSets(ctx, deps);
    // Not derived here (too deep, or rules that cannot be opened): the write goes on and the stale pass catches up.
    if (!run) return { ...IDLE, active: true, touches: () => true, run: async (entries) => { await markTableStale(ctx, deps); return IDLE.run(entries); } };
    const sets = deps.detailsOnly ? run.sets.filter((o) => o.details) : run.sets;
    if (!sets.length) { run.close(); return IDLE; }
    const own = new Set((ctx.table.fields || []).map((f) => f.key));
    const sources = new Set(sets.flatMap((o) => o.session.sources).filter((k) => own.has(k)));
    const targets = deps.detailsOnly ? [] : run.targets;
    return {
        active: true,
        columns: storedFields(ctx.table, [...sources, ...targets]),
        targets,
        touches: (values) => keysOf(values).some((k) => sources.has(k)),
        run: (entries) => runSets(ctx, sets, entries, deps),
        close: run.close,
    };
}

/** Derive the rows of a create (one or a batch). `after(ids)` writes their details once they exist. */
export async function deriveForCreate(ctx: WriteCtx, rows: Obj[], deps: SyncDeps = {}): Promise<WriteDerived> {
    const handle = openWriteDerive(ctx, deps);
    try {
        if (!handle.active || !rows.some((r) => handle.touches(r))) return { values: rows, after: NOTHING_AFTER };
        return await handle.run(rows.map((values) => ({ values })));
    } finally { handle.close(); }
}

/** Derive the values of an update of one row (its stored row is read when the values touch a source). */
export async function deriveForUpdate(ctx: WriteCtx, recordId: string, values: Obj, deps: SyncDeps = {}): Promise<{ values: Obj; after: () => Promise<void> }> {
    const handle = openWriteDerive(ctx, deps);
    try {
        if (!handle.active || !handle.touches(values)) return { values, after: NOTHING_AFTER };
        const [stored] = await readRows(ctx.app, ctx.table, handle.columns, [recordId], deps);
        // No such row: the update changes nothing, so there is nothing to derive.
        if (!stored) return { values, after: NOTHING_AFTER };
        const out = await handle.run([{ values, stored }]);
        return { values: out.values[0], after: () => out.after([recordId]) };
    } finally { handle.close(); }
}

/** How a write after the fact reaches the store (deriveBackfill.mts writeDiffs). */
export type RederiveDeps = SyncDeps & Parameters<typeof import('./deriveBackfill.mts').writeDiffs>[2];

/** A row a write already changed: its id and the values the write gave it. */
export type WrittenRow = { id: string; values: Obj };

/**
 * Derive rows a write changed, AFTER the write (one that cannot derive before it: the statements
 * of a transaction are compiled ahead). The rows whose written values touch a source are read,
 * the rules run as they would have before the write, and the fields set's targets that differ are
 * written (guarded updates, as a backfill writes them; no record trigger), then the details rows.
 */
export async function rederiveRows(ctx: WriteCtx, writes: WrittenRow[], deps: RederiveDeps = {}): Promise<void> {
    const handle = openWriteDerive(ctx, deps);
    try {
        const touching = handle.active ? writes.filter((w) => handle.touches(w.values)) : [];
        if (!touching.length) return;
        const snapshots = new Map<string, RowSnapshot>();
        const stored = await readRows(ctx.app, ctx.table, handle.columns, touching.map((w) => w.id), { ...deps, snapshots });
        if (!stored.length) return;
        const written = new Map(touching.map((w) => [w.id, w.values]));
        const entries = stored.map((row) => ({ values: pickPresent(row, Object.keys(written.get(String(row.id)) || {})), stored: row }));
        const out = await handle.run(entries);
        const backfill = nodeRequire('./deriveBackfill.mts') as typeof import('./deriveBackfill.mts');
        const diffs = backfill.diffsOf(ctx.table, stored, out.values.map((v, i) => ({ ...stored[i], ...v })), handle.targets);
        if (await backfill.writeDiffs(ctx, diffs, { ...deps, snapshots }) < diffs.length) {
            await markTableStale(ctx, deps);
            return;
        }
        await out.after(stored.map((row) => String(row.id)));
    } finally { handle.close(); }
}
