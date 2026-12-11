/**
 * Reconcile: a full load with `deletes: 'reconcile'` marks the rows its source no longer has.
 *
 * Every chunk writes the keys it read into the run's table of seen keys (`_bf_seen_<run>`, in the
 * erasure register of erase.mts), resumed runs included. When the last page is in, the rows of the
 * raw table that are live and were not seen get `_bf_deleted_at` (a tombstone: the row stays, a
 * later load that sees the key again clears it), and the seen keys are dropped.
 *
 * THE GUARD. A source that answers with far fewer rows than before (an expired login that gives an
 * empty list, a filter changed at the source) must not wipe a table. When the rows not seen are
 * more than STUDIO_WH_DELETE_GUARD_PERCENT of the live rows (default 50; 0: no guard), nothing is
 * marked and the run fails with a sentence that names the value.
 */

import { createRequire } from 'node:module';

import { assertRegisteredTable, type TxRun } from './erase.mts';

const nodeRequire = createRequire(import.meta.url);
const { envInt } = nodeRequire('../../utils/envNumber.mts') as { envInt: (name: string, dflt: number, o?: { min?: number; max?: number }) => number };

const qi = (name: string) => `"${name.replace(/"/g, '""')}"`;

export const DELETE_GUARD_CODE = 'delete_guard';

/** Whether a load reconciles: a full read of the source with `deletes: 'reconcile'`. */
export function reconciles(load: Record<string, unknown>): boolean {
    return load.deletes === 'reconcile' && load.strategy === 'full';
}

/** The table of the keys run `run` saw (erase.mts registers the name). */
export function seenTableOf(run: string): string {
    const digits = String(run).replace(/\D/g, '');
    if (!digits) throw new Error(`a run id without digits: ${run}`);
    return `_bf_seen_${digits}`;
}

/** Share of the live rows a reconcile may mark at once, in percent (0: no guard). */
export function deleteGuardPercent(): number {
    return envInt('STUDIO_WH_DELETE_GUARD_PERCENT', 50, { min: 0, max: 100 });
}

/** Create the run's table of seen keys (again, on a resume: it is kept). */
export async function ensureSeenTable(run: TxRun, jobId: string): Promise<string> {
    const name = seenTableOf(jobId);
    assertRegisteredTable(name);
    await run(`CREATE TABLE IF NOT EXISTS ${qi(name)} (k TEXT PRIMARY KEY)`);
    return name;
}

export class DeleteGuardError extends Error {
    code = DELETE_GUARD_CODE;
    status = 409;
}

/**
 * Mark the live rows of `tableKey` that run `jobId` did not see, inside the caller's transaction,
 * and drop the seen keys. Answers how many rows were marked, or the guard's error (nothing marked,
 * the seen keys dropped all the same): the caller throws it after the commit.
 */
export async function reconcileTable(run: TxRun, tableKey: string, jobId: string): Promise<{ marked: number } | { refused: DeleteGuardError }> {
    const seen = seenTableOf(jobId);
    const t = qi(tableKey);
    const unseen = `${t}."_bf_deleted_at" IS NULL AND NOT EXISTS (SELECT 1 FROM ${qi(seen)} s WHERE s.k = ${t}."_bf_key")`;
    const counts = await run(`SELECT (SELECT count(*) FROM ${t} WHERE "_bf_deleted_at" IS NULL) AS live, (SELECT count(*) FROM ${t} WHERE ${unseen}) AS gone`);
    const live = Number(counts.rows[0]?.live) || 0;
    const gone = Number(counts.rows[0]?.gone) || 0;
    const guard = deleteGuardPercent();
    const refused = gone > 0 && guard > 0 && gone * 100 > live * guard;
    const marked = gone && !refused ? (await run(`UPDATE ${t} SET "_bf_deleted_at" = NOW(), "_bf_run" = ?, "updated_at" = NOW() WHERE ${unseen}`, [Number(jobId)])).changes : 0;
    await run(`DROP TABLE IF EXISTS ${qi(seen)}`);
    if (!refused) return { marked };
    return { refused: new DeleteGuardError(`The source no longer has ${gone} of the ${live} rows, more than STUDIO_WH_DELETE_GUARD_PERCENT (${guard}%) allows at once, so no row was marked as deleted. Check the source; when it is right, raise STUDIO_WH_DELETE_GUARD_PERCENT and run the load again.`) };
}
