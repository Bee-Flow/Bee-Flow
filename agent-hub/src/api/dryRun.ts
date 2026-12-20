import { deepEqual } from '../utils/deepEqual';

/**
 * Reduce one run snapshot for the editor only. The history API keeps all
 * attempts, while a node (including a namespaced flowlet call) needs the
 * last result. Do this before merging with an earlier partial run: the
 * next run's first attempt supersedes every attempt of the previous run.
 */
export function editorStepRows(rows: Array<Record<string, unknown>>) {
    const latest = new Map<unknown, Record<string, unknown>>();
    for (const row of rows) {
        const previous = latest.get(row.stepId);
        if (!previous || (Number(row.attempts) || 1) >= (Number(previous.attempts) || 1)) {
            latest.set(row.stepId, row);
        }
    }
    return [...latest.values()];
}

/**
 * The drawer displays input, errors, timing and access restrictions too.
 * A row with unchanged output may have lost its previously visible input.
 */
export function stepRowUnchanged(a: Record<string, unknown> | null, b: Record<string, unknown> | null) {
    return deepEqual(a, b);
}

/**
 * Replace one step's run row with an error row after a failed "Execute step".
 *
 * A failed execute used to leave the PREVIOUS run's row in place, so the panel
 * kept showing that run's output under a green "Success" badge — the user reads
 * it as the result of the run that just failed (BFSF-360). We deliberately do
 * not reuse the old row's fields: `output`, `durationMs`, `runId` and friends
 * all belong to the attempt that succeeded, and only the error is true now.
 * status 'error' is the same value the server records, so the red node border
 * and NodeDetailView's "Retry from here" light up as they would for a run-time
 * failure.
 *
 * Sub-rows recorded by this step's flowlet internals are namespaced
 * `<stepId>/<subStepId>` by the runner (recursively, e.g. `cl1/cl2/out`), so
 * they belong to the same superseded attempt and go with it.
 */
export function markStepFailed(steps: unknown, stepId: string, error?: string) {
    const rows = Array.isArray(steps) ? steps : [];
    if (!stepId) return rows;
    const prefix = `${stepId}/`;
    const failed = { stepId, parentStepId: null, status: 'error', error: error || 'Execute step failed', output: null };
    const out = [];
    let replaced = false;
    for (const st of rows) {
        if (!st) continue;
        if (st.stepId === stepId && !st.parentStepId) { out.push(failed); replaced = true; continue; }
        if (typeof st.stepId === 'string' && st.stepId.startsWith(prefix)) continue;
        out.push(st);
    }
    if (!replaced) out.push(failed);
    return out;
}
