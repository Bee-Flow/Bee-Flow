/**
 * The Quality tab's figures: the approval rate of rated answers, the
 * terminations by type and the share that looks caused by a large input.
 * Ported from agent-hub quality/qualityModel.ts and utils/terminationsModel.ts;
 * `quality.lockstep.test.ts` runs both beside these.
 */

import type { Termination, TerminationSummary, TerminationType } from './types';

export const TERMINATION_TYPES: readonly TerminationType[] = ['max_tokens', 'max_iterations', 'error', 'aborted'];

export const LARGE_INPUT_TOKEN_THRESHOLD = 8000;
export const LARGE_ATTACHMENT_BYTES_THRESHOLD = 256 * 1024;

const CONTEXT_OVERFLOW_ERROR_CODES = new Set(['payload_too_large', 'context_overflow']);

/** The share of ratings that are positive, as a whole percent; null with no ratings. */
export function approvalPct(up: number, down: number): number | null {
    const u = Number(up) || 0;
    const d = Number(down) || 0;
    return u + d > 0 ? Math.round((u / (u + d)) * 100) : null;
}

/**
 * A stop is "input-driven" when the prompt or attachment was unusually large.
 * The token checks apply only when `showTokens` is true: the cloud customer
 * view never learns a token magnitude.
 */
export function isLargeInput(row: Termination, showTokens: boolean): boolean {
    if (row.type === 'error' && !CONTEXT_OVERFLOW_ERROR_CODES.has(row.errorCode ?? '')) return false;
    if (row.attachmentBytes >= LARGE_ATTACHMENT_BYTES_THRESHOLD) return true;
    if (!showTokens) return false;
    if (row.promptTokens >= LARGE_INPUT_TOKEN_THRESHOLD) return true;
    const total = row.promptTokens + row.completionTokens;
    return total > 0 && row.promptTokens / total >= 0.85 && row.type === 'max_tokens';
}

/** Terminations that look caused by a big prompt or attachment. */
export const largeInputCount = (rows: readonly Termination[], showTokens: boolean): number =>
    rows.filter((r) => isLargeInput(r, showTokens)).length;

/** The summary's buckets in display order. */
export function typeCounts(by: TerminationSummary['byType'] | undefined): Record<TerminationType, number> {
    return {
        max_tokens: by?.max_tokens || 0,
        max_iterations: by?.max_iterations || 0,
        error: by?.error || 0,
        aborted: by?.aborted || 0,
    };
}

/** Coverage of the ratings (or stops) over all AI calls, to one decimal; null without the call count. */
export function coveragePct(count: number, totalCalls: number | undefined | null): number | null {
    return totalCalls && totalCalls > 0 ? Math.round((count / totalCalls) * 1000) / 10 : null;
}
