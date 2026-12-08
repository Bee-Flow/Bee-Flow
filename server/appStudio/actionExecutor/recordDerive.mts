/**
 * The derived values of a record write: what the record writes (records.js writeRecord and
 * writeRecordBatch, replaceRecords.mts) ask the table's derive rules before and after a write.
 *
 *   const derived = await deriveCreates(ctx, rows, derive);   // before the insert
 *   …insert derived.rows…
 *   await derived.after(ids);                                 // after it: the details rows
 *
 * `derive` is the write's option: true (the default) runs every rule set of the table, false
 * none (the values already hold what the rules make of them: a backfill, a seed), 'details' only
 * the sets of details tables (the mailbox file import derives the fields of its rows itself).
 *
 * The rules are reached by their feature name (boot/featureModules.js, derive/deriveSync.mts):
 * they write rows through the record writes (a link rule, a details table), so the record layer
 * never requires them. A table without rules never loads them.
 */

import { createRequire } from 'node:module';
import type { WriteCtx } from '../derive/deriveSync.mts';

const nodeRequire = createRequire(import.meta.url);

type Obj = Record<string, unknown>;
export type DeriveOption = boolean | 'details' | undefined;
type Ctx = { app: WriteCtx['app']; model: unknown; table: unknown };
type DeriveSync = typeof import('../derive/deriveSync.mts');

const NOTHING_AFTER = async (): Promise<void> => {};

/** True when the table has derive rules (`derive`, or rule sets for a details table). */
export function hasDeriveRules(table: unknown): boolean {
    const t = (table && typeof table === 'object' ? table : {}) as { derive?: unknown; deriveDetails?: unknown };
    return (Array.isArray(t.derive) && t.derive.length > 0) || (Array.isArray(t.deriveDetails) && t.deriveDetails.length > 0);
}

function deriveSync(): DeriveSync {
    return (nodeRequire('../../core/featureModules') as { featureModule: (name: string) => DeriveSync }).featureModule('appStudio/derive/deriveSync');
}

const writeCtx = (ctx: Ctx): WriteCtx => ctx as WriteCtx;

/** The rows of a create with their derived fields, and what follows the insert (the details rows). */
export async function deriveCreates<R extends Obj>(ctx: Ctx, rows: R[], derive: DeriveOption): Promise<{ rows: R[]; after: (ids: Array<string | null | undefined>) => Promise<void> }> {
    if (derive === false || !hasDeriveRules(ctx.table)) return { rows, after: NOTHING_AFTER };
    const out = await deriveSync().deriveForCreate(writeCtx(ctx), rows, { detailsOnly: derive === 'details' });
    return { rows: out.values as R[], after: out.after };
}

/** The values of an update with the derived fields they change, and what follows it (the details row). */
export async function deriveUpdate<V extends Obj>(ctx: Ctx, recordId: string, values: V, derive: DeriveOption): Promise<{ values: V; after: () => Promise<void> }> {
    if (derive === false || !hasDeriveRules(ctx.table)) return { values, after: NOTHING_AFTER };
    const out = await deriveSync().deriveForUpdate(writeCtx(ctx), recordId, values, { detailsOnly: derive === 'details' });
    return { values: out.values as V, after: out.after };
}
