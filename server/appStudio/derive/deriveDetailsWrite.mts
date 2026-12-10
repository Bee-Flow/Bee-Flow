/**
 * Writing a details table (deriveDetails.mts says what one is): the values a rule set made for
 * each row of the parent table go into one row of the details table each, by an upsert keyed on
 * the link field (actionExecutor/upsertByKey.mts): created the first time, updated after.
 *
 * In parts of MAX_BATCH_STATEMENTS rows (stores/lib/appEngineLimits.mts): a part's new rows are
 * one batch of inserts, and a details table whose inserts cannot be joined (an autonumber field)
 * would otherwise hand the engine one statement per row, more than one batch takes.
 */

import { createRequire } from 'node:module';
import type { DetailsTarget } from './deriveDetails.mts';
import type { DeriveTable, Obj } from './deriveShape.mts';
import { readRows, storedFields, type RowSnapshot, type RowsDeps } from './deriveRows.mts';
import { MAX_BATCH_STATEMENTS } from '../../stores/lib/appEngineLimits.mts';

const nodeRequire = createRequire(import.meta.url);

type App = { id: string; userId: string; organizationId?: string | null };
type Model = { tables?: unknown[]; connectors?: unknown };

type Viewer = { id: string; role: string };
export type UpsertFn = (app: App, model: unknown, table: never, rows: Obj[], opts: { keyFields: string[]; viewer: Viewer; dryRun?: boolean }) => Promise<{ inserted: string[]; updated: number; unchanged: number; wouldInsert: number }>;
export type DetailsWriteDeps = { upsertRows?: UpsertFn };

/** One parent row's details: the parent's id and the values the set made for it. */
export type DetailsRow = { id: string; values: Obj };
export type DetailsWritten = { inserted: number; updated: number; unchanged: number };
export type PageDetails = { target: DetailsTarget; targets: string[]; rows: DetailsRow[] };
type Parent = { app: App; model: Model; table: DeriveTable };

function upsertOf(deps: DetailsWriteDeps): UpsertFn {
    return deps.upsertRows || ((...a) => (nodeRequire('../actionExecutor/upsertByKey.mts') as { upsertRowsByKey: UpsertFn }).upsertRowsByKey(...a));
}

/**
 * Write the details of `rows` into the details table: one row per parent, found by the link field
 * (created when missing, updated when a value differs, left alone when not). `targets` are the
 * fields the set writes; one a failed rule left out of a row is not written for it. A dry run
 * writes nothing and counts what would be written.
 */
export async function writeDetails(ctx: { app: App; model: Model }, target: DetailsTarget, rows: DetailsRow[], opts: { targets: string[]; dryRun?: boolean; deps?: DetailsWriteDeps }): Promise<DetailsWritten> {
    if (!rows.length) return { inserted: 0, updated: 0, unchanged: 0 };
    const linkKey = target.link.key;
    const records = rows.map((r) => {
        const out: Obj = { [linkKey]: r.id };
        // A target a failed rule left out of the row keeps what is stored (deriveCompile.mts keepAsCame).
        for (const k of opts.targets) if (Object.hasOwn(r.values, k)) out[k] = r.values[k];
        return out;
    });
    const upsert = upsertOf(opts.deps || {});
    const out: DetailsWritten = { inserted: 0, updated: 0, unchanged: 0 };
    for (let at = 0; at < records.length; at += MAX_BATCH_STATEMENTS) {
        const res = await upsert(ctx.app, ctx.model, target.table as never, records.slice(at, at + MAX_BATCH_STATEMENTS), {
            keyFields: [linkKey], viewer: { id: ctx.app.userId, role: 'owner' }, dryRun: opts.dryRun === true,
        });
        out.inserted += opts.dryRun ? res.wouldInsert : res.inserted.length;
        out.updated += res.updated;
        out.unchanged += res.unchanged;
    }
    return out;
}

/** Details rows of a backfill page, written or counted in a dry run. */
export async function writeDetailsPage(ctx: Parent, details: PageDetails[], deps: DetailsWriteDeps | undefined, dryRun: boolean): Promise<number> {
    let changed = 0;
    for (const { target, rows, targets } of details) {
        const result = await writeDetails(ctx, target, rows, { targets, dryRun, deps });
        changed += result.inserted + result.updated;
    }
    return changed;
}

/** Check the parent against the snapshot, allowing for the fields the backfill itself wrote. */
export async function parentInputsChanged({ app, table }: Parent, before: Map<string, RowSnapshot>, written: Map<string, Obj>, deps: RowsDeps): Promise<boolean> {
    const fields = storedFields(table, Object.keys(before.values().next().value ?? {}));
    const fieldMap = new Map(fields.map((f) => [f.key, f]));
    const snapshots = new Map<string, RowSnapshot>();
    const rows = await readRows(app, table, fields, [...before.keys()], { ...deps, snapshots });
    const { sameRow } = nodeRequire('../actionExecutor/upsertByKey.mts') as typeof import('../actionExecutor/upsertByKey.mts');
    return rows.length !== before.size || rows.some((row) => {
        const id = String(row.id);
        const after = written.get(id) ?? {};
        if (!sameRow(row, after, fieldMap, [])) return true;
        return Object.entries(before.get(id) ?? {}).some(([key, value]) => !Object.hasOwn(after, key) && snapshots.get(id)?.[key] !== value);
    });
}
