/**
 * The short sentence the Activity list leads a problem with (studio_activity.problem.<headline>), per
 * class of the problems of the run log (runProblem.mts PROBLEM_REASONS): what happened, in the words a
 * person who keeps the app's data uses ("The sign-in to CRM no longer works", "A key of Invoices is no
 * longer unique"). The full sentence of the problem, with what to do, stays beside it. Every reason has
 * a headline; a reason no class names leads with "did not succeed".
 */

import { PROBLEM_REASONS, type ProblemReason } from './runProblem.mts';

export const HEADLINES = [
    'sign_in', 'no_answer', 'source_error', 'settings', 'column_gone', 'file_changed', 'file', 'formula', 'key_not_unique', 'join_twice',
    'held', 'held_back', 'warned', 'quota', 'many_gone', 'waits_for_you', 'turned_off', 'too_long', 'try_again', 'gone', 'cancelled', 'failed',
] as const;
export type Headline = typeof HEADLINES[number];

const BY_REASON: Readonly<Partial<Record<ProblemReason, Headline>>> = Object.freeze({
    access_denied: 'sign_in', connection: 'sign_in',
    timeout: 'no_answer', unreachable: 'no_answer', source_unavailable: 'no_answer', source_unavailable_retry: 'no_answer',
    source_busy: 'no_answer', source_busy_retry: 'no_answer',
    source_error: 'source_error', source_failed: 'source_error', not_data: 'source_error', too_large: 'source_error',
    source_settings: 'settings', settings_invalid: 'settings', request_refused: 'settings', address_not_found: 'settings',
    key_missing: 'column_gone',
    header_missing: 'file_changed', sheet_missing: 'file_changed',
    file_missing: 'file', file_unreadable: 'file',
    recipe_invalid: 'formula',
    keys_not_unique: 'key_not_unique',
    join_not_unique: 'join_twice',
    check_held: 'held', recipe_shifted: 'held', recipe_rows_shifted: 'held',
    swap_held: 'held_back',
    check_warned: 'warned',
    quota: 'quota',
    delete_guard: 'many_gone',
    unconfirmed: 'waits_for_you', paused: 'waits_for_you',
    warehouse_off: 'turned_off', consent: 'turned_off', engine: 'turned_off', capability_off: 'turned_off', owner_inactive: 'turned_off',
    too_long: 'too_long', refresh_timeout: 'too_long',
    swap_busy: 'try_again', model_changed: 'try_again', refresh_busy: 'try_again', erased_meanwhile: 'try_again',
    model_gone: 'gone', source_gone: 'gone', app_gone: 'gone', source_removed: 'gone',
    cancelled: 'cancelled',
});

/** The headline of a problem reason (an unknown one: `failed`). */
export function headlineOf(reason: string | null | undefined): Headline {
    return (typeof reason === 'string' && Object.hasOwn(BY_REASON, reason) ? BY_REASON[reason as ProblemReason] : undefined) ?? 'failed';
}

/** Every reason of the run log with its headline (the dictionary test walks it). */
export function headlinesByReason(): Array<[ProblemReason, Headline]> {
    return PROBLEM_REASONS.map((r) => [r, headlineOf(r)]);
}
