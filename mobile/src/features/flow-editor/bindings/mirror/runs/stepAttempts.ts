/**
 * One top-level row per step, in first-seen order. The polling snapshots
 * may include earlier attempts after the final one. Match runOutcome.finalRows
 * when attempts are numbered, and prefer the newest observation on ties.
 */
export function finalStepAttempts<T extends { stepId?: string; parentStepId?: unknown; attempts?: unknown }>(rows: T[]): T[] {
    const last = new Map<string, T>();
    for (const row of rows) {
        if (!row?.stepId || row.parentStepId) continue;
        const prior = last.get(row.stepId);
        if (!prior || (Number(row.attempts) || 1) >= (Number(prior.attempts) || 1)) last.set(row.stepId, row);
    }
    return [...last.values()];
}
