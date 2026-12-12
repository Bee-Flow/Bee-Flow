/**
 * What the three data test kinds (load.mts, recipe.mts, measure.mts) share: the report of a test
 * that could not run (never a green one: `infra`, with what is missing said in one sentence), the
 * test copy of the app they run in, and the rule that a test over raw rows is the owner's.
 *
 * The test copy is the only place their rows live: given rows are written into its schema, the
 * statement runs there, and the copy is put back from its seed after the test (goLive/twin.mts
 * runTest). Nothing is read from the app's own tables and nothing is written outside the copy.
 */

import { coverageOf } from '../coverage.mts';
import type { ExpectationResult } from '../expectations.mts';
import type { TestRow } from '../../../stores/studioApp/tests.mts';
import type { Obj, RunCtx, TestReport, TestStatus } from '../testTypes.mts';
import type { TwinSession } from '../../goLive/twin.mts';
import type { TxRun } from '../../warehouse/erase.mts';
import { HIDDEN_TABLE_DDL } from '../../warehouse/hiddenTables.mts';

/** The parts of a report every kind of this file fills the same way. */
export function baseOf(t: TestRow) {
    return {
        id: t.id, kind: t.kind, target: t.target, name: t.name, wasStatus: t.lastStatus, revision: t.revision, free: true,
        coverage: coverageOf({ origin: t.origin, intent: t.intent, confirmedBy: t.confirmedBy, smoke: false }),
    };
}

/** A report with the given status, the time the test took and (where it failed) its lines. */
export function finish(c: RunCtx, t: TestRow, started: number, r: { status: TestStatus; failures?: ExpectationResult[]; code?: string; error?: string; touch?: Obj }): TestReport {
    return { ...baseOf(t), ms: Math.max(0, c.deps.run.now() - started), failures: [], ...r };
}

/** The test could not run here: not green, not red, and the sentence says what is missing. */
export function couldNotRun(c: RunCtx, t: TestRow, started: number, code: string, error: string): TestReport {
    return finish(c, t, started, { status: 'infra', code, error });
}

/** The test no longer fits the app: an error with the reason, nothing run. */
export function stale(c: RunCtx, t: TestRow, started: number, why: string): TestReport {
    return finish(c, t, started, { status: 'error', code: 'stale', error: `The test no longer fits the app: ${why}` });
}

/** The test copy of the round, or the report of why there is none. */
export function copyOf(c: RunCtx, t: TestRow, started: number): TwinSession | TestReport {
    if (c.twin) return c.twin;
    const why = c.twinUnavailable;
    return couldNotRun(c, t, started, why?.code ?? 'needs_twin', why?.error ?? 'This test runs in the test copy of the app, which this server does not have.');
}

export const isReport = (v: TwinSession | TestReport): v is TestReport => 'status' in v && 'failures' in v;

/** The hidden tables of the load path (warehouse/hiddenTables.mts): every one a load may leave in the copy. */
const HIDDEN_NAMES = `(${Object.keys(HIDDEN_TABLE_DDL).map((n) => `'${n}'`).join(', ')})`;

/** Drop what a load leaves in the copy beside its tables: the hidden tables of the load path. */
export async function dropLoadTables(run: TxRun): Promise<void> {
    const { rows } = await run(`SELECT c.relname AS name FROM pg_catalog.pg_class c WHERE c.relkind = 'r' AND c.relnamespace = (SELECT oid FROM pg_catalog.pg_namespace WHERE nspname = current_schema()) AND (c.relname IN ${HIDDEN_NAMES} OR c.relname LIKE '_bf_seen_%')`);
    for (const r of rows) await run(`DROP TABLE IF EXISTS "${String(r.name).replace(/"/g, '""')}"`);
}

/** Whether `userId` owns the app: a test over raw rows is the owner's to write, read and run. */
export const isOwnerOf = (app: { userId?: unknown }, userId: string): boolean => !!userId && app.userId === userId;
