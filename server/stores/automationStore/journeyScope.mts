/**
 * A shared root id is a grouping hint. Read only rows that belong to the
 * same automation and run owner as the addressed leg ($1), even when
 * older data has an incomplete or incorrectly associated root.
 */
export const JOURNEY_RUN_IDS = `SELECT leg.id
          FROM automation_runs origin
          JOIN automation_runs leg ON COALESCE(leg.root_run_id, leg.id) = COALESCE(origin.root_run_id, origin.id)
             AND leg.automation_id = origin.automation_id AND leg.user_id = origin.user_id
         WHERE origin.id = $1`;

/**
 * A resumed step can start counting attempts at one again. Keep all
 * attempts on the leg that actually answered it, in the original step's
 * place. Rows arrive grouped by leg, oldest first.
 */
export function latestLegSteps<T extends { run_id: string; step_id: string }>(rows: T[]): T[] {
    const byStep = new Map<string, T[]>();
    for (const row of rows) {
        const attempts = byStep.get(row.step_id);
        if (attempts?.[0]?.run_id === row.run_id) attempts.push(row);
        else byStep.set(row.step_id, [row]);
    }
    return [...byStep.values()].flat();
}

/**
 * The timeline retains distinct failed attempts for diagnosis. A pending
 * question is superseded by its answer, including any prior attempts on
 * that pause. For a repeated attempt number the last row wins, in its
 * original chronological position. The status summary only uses the
 * latest leg (above).
 */
export function journeyTimelineSteps<T extends { run_id: string; step_id: string; attempts: number; status: string }>(rows: T[]): T[] {
    const history = new Map<string, { paused?: string; attempts: Map<number, T> }>();
    for (const row of rows) {
        let step = history.get(row.step_id);
        if (!step || (step.paused && step.paused !== row.run_id)) {
            step = { attempts: new Map() };
            history.set(row.step_id, step);
        }
        step.attempts.set(row.attempts, row);
        if (row.status?.startsWith('awaiting_')) step.paused = row.run_id;
    }
    return rows.filter(row => history.get(row.step_id)?.attempts.get(row.attempts) === row);
}
