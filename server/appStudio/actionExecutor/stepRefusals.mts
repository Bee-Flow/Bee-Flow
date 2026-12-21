/**
 * The refusals of a record write that a step answers with their own words (actionExecutor/records.js
 * re-exports them for the filter-scoped writes): a linked table's source refusing, and a row of a
 * Solution stage's reference table.
 */

import { createRequire } from 'node:module';

const nodeRequire = createRequire(import.meta.url);
const queryCompiler = nodeRequire('../queryCompiler') as { RowsLockedError: new (...args: unknown[]) => Error };

export type StepRefusal = { ok: false; error: string; code: string };

/**
 * Every refusal of the rights layer carries `safe:true`, the same flag the read path
 * uses (`appStudio/readError.js`), and comes back as a step error WITH the message in it.
 * Without that translation the dispatcher would collapse a 422 or a 503 into "Step failed",
 * and then it would say "something went wrong" where "this table is linked read-only" belongs.
 *
 * Everything without the flag passes UNTOUCHED to the dispatcher, which already knows
 * AccessError (403), CompileError (422) and the quota form (409).
 */
export function sourceRefusal(e: unknown): StepRefusal | null {
    const err = e as { safe?: unknown; message?: unknown; code?: unknown } | null;
    if (!err || err.safe !== true || err.code === 'business_rule') return null;
    return { ok: false, error: String(err.message), code: 'datatable_source' };
}

/**
 * A row write to a Solution stage's reference table (queryCompiler
 * RowsLockedError): the rows are the release's. Answered as a step failure
 * that keeps its code, so the app can say "change it in Dev and deploy"
 * instead of the dispatcher's generic "Step failed". The record API and the
 * other choke-point callers get the error itself (status 409, code
 * `managed_part`) and answer it as their own 409.
 */
export function managedRefusal(e: unknown): StepRefusal | null {
    if (!(e instanceof queryCompiler.RowsLockedError)) return null;
    return { ok: false, error: e.message, code: 'managed_part' };
}
