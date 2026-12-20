import { missedStep, simulatedSkip, storedSkipReason } from '../../shared/automation/stepSkips.mts';

type Row = { skippedReason?: unknown; status?: string };

/** A loop body has no recorded steps. Carry an actual skip up to its enclosing row, even across a
 * later success. Keep the same exclusions and precedence as the run's outcome. */
export function missedReason(previous: string | undefined, candidate: unknown, stepType?: string): string | undefined {
    if (previous && !simulatedSkip(previous)) return previous;
    const reason = storedSkipReason('skipped', candidate, stepType);
    if (!reason || !missedStep({ status: 'skipped', skippedReason: reason })) return previous;
    return reason;
}

/** Counts come from executor metadata only. User fields such as output.error or output.skipped are data. */
export function itemOutcome(rows: readonly Row[]) {
    let skippedReason: string | undefined;
    let skippedCount = 0;
    let failed = 0;
    for (const row of rows) {
        if (row.status === 'error') failed++;
        if (row.status !== 'skipped') continue;
        skippedCount++;
        skippedReason = missedReason(skippedReason, row.skippedReason);
    }
    return { counts: { succeeded: rows.length - failed - skippedCount, failed, skippedCount }, skippedReason };
}
