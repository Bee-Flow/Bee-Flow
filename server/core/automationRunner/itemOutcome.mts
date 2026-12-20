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

/** A branch has individual step rows as well as a result that later steps
 * can read. A missed action survives a later success. Expected skips count
 * only if the entire branch skipped. Never infer these flags from user data. */
export function bodyOutcome(mode: string, suppressed: boolean | undefined, branchIndex: number | null) {
    const branch = branchIndex !== null;
    if (!suppressed && !branch) return null;
    let missed: string | undefined;
    let lastSkip: string | null = null;
    let onlySkipped = branch;
    let simulated = false;
    return {
        observe(action: { skippedReason?: string; dryRunSynthesised?: boolean }, type?: string) {
            missed = missedReason(missed, action.skippedReason, type);
            if (!branch) return;
            lastSkip = storedSkipReason('skipped', action.skippedReason, type);
            if (!lastSkip) onlySkipped = false;
            if (mode === 'dry_run' && action.dryRunSynthesised) simulated = true;
        },
        flags() {
            const reason = missed || (onlySkipped && lastSkip);
            return { ...(reason ? { skippedReason: reason } : {}), ...(simulated ? { dryRunSynthesised: true } : {}) };
        },
    };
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
