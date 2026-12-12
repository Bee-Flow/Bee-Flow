/**
 * The budget of a question: how long a measure query or a read of a model table should take, and when
 * it is stopped. A target to measure against, like the token budget of a turn: a question over its
 * target still answers, is counted as slow in the question log (questionLog.mts), and three misses of
 * the same shape make the learning job look at it (speedLearn.mts).
 *
 *   STUDIO_QUESTION_TARGET_MS               1000   the target of a tile, a chart or the rows behind a
 *                                                  number; 0 = no question counts as slow
 *   STUDIO_MEASURE_STATEMENT_TIMEOUT_MS    15000   the stop of a measure query (the statement is
 *                                                  cancelled; stores/lib/appEngineLimits.mts)
 *   STUDIO_APP_READ_STATEMENT_TIMEOUT_MS   30000   the stop of a read of a table
 */

import { createRequire } from 'node:module';

const nodeRequire = createRequire(import.meta.url);
const { envInt } = nodeRequire('../../utils/envNumber.mts') as { envInt: (name: string, dflt: number, o?: { min?: number }) => number };
const { statementTimeoutMs } = nodeRequire('../../stores/lib/appEngineLimits.mts') as typeof import('../../stores/lib/appEngineLimits.mts');

/** The target in milliseconds; 0 when no question counts as slow. */
export function questionTargetMs(): number {
    return envInt('STUDIO_QUESTION_TARGET_MS', 1000, { min: 0 });
}

/** The stop of a question of this kind in milliseconds (0: no stop). */
export function questionStopMs(kind: 'measure' | 'read' = 'measure'): number {
    return statementTimeoutMs(kind) ?? 0;
}

/** Whether a question that took `ms` missed its target. */
export function isOverTarget(ms: number): boolean {
    const target = questionTargetMs();
    return target > 0 && ms > target;
}

/** The budget as the Speed panel shows it. */
export function questionBudget(): { targetMs: number; stopMs: number } {
    return { targetMs: questionTargetMs(), stopMs: questionStopMs('measure') };
}
