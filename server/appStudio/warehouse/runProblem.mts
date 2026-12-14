/**
 * What went wrong in a load, as a sentence a person can act on: the run log (warehouseService.mts),
 * a read in the source wizard that the source refused, and a refused request of the owner (wizard.mts,
 * warehouseService.mts) carry it beside the code and the technical text, which stay available on
 * request. A problem is a key of the studio_warehouse namespace with its values, so the screen shows
 * it in the person's language; its English is the dictionary's own (i18n/defaults/en/studio_warehouse.js),
 * never a second copy.
 *
 * Every code a load, a waiting run or a refusal can carry has a class (the codes of loadRun.mts,
 * dataJobs.mts, fileSource.mts, quota.mts, reconcile.mts, sourceTools.mts and the connectors). A
 * connector's own failure says what the source answered only in its text ("connector fetch failed
 * (404)", "(timeout)", "connector response was not JSON"): that text, and only that form, is read with
 * plain string operations. An integration's own message is never guessed at: it stays in the details.
 *
 * The sentence follows the state of the run: a source that asked to wait "tries again by itself" only
 * while its run is queued (a failed run, or a read in the wizard, says to try again later); a running
 * run has no problem (an earlier wait is over); a cancelled run says it was cancelled. A read that
 * failed in a way no class knows says the source could not be read, never that a load went wrong.
 */

import { createRequire } from 'node:module';

const nodeRequire = createRequire(import.meta.url);

export const PROBLEM_REASONS = [
    'address_not_found', 'access_denied', 'request_refused', 'source_error', 'timeout', 'unreachable', 'too_large',
    'not_data', 'source_failed', 'source_busy', 'source_busy_retry', 'source_unavailable', 'source_unavailable_retry',
    'database_unreadable', 'database_missing', 'database_server', 'database_incomplete',
    'source_settings', 'connection', 'key_missing', 'source_gone', 'quota', 'delete_guard', 'file_missing', 'header_missing',
    'sheet_missing', 'file_unreadable', 'too_many_attempts', 'too_long', 'load_failed', 'warehouse_off', 'consent', 'app_gone',
    'owner_inactive', 'capability_off', 'engine', 'unconfirmed', 'paused', 'source_in_use', 'settings_invalid', 'cancelled',
    'reason_required', 'remove_refused', 'save_refused', 'source_removed',
    'keys_not_unique', 'swap_held', 'swap_busy', 'model_changed', 'refresh_timeout', 'refresh_failed', 'recipe_invalid', 'model_gone', 'model_access_confirm',
    'check_held', 'check_warned', 'join_not_unique', 'held_gone', 'role_not_proven', 'model_fields_in_use', 'refresh_busy',
    'erased_meanwhile', 'recipe_shifted', 'recipe_rows_shifted', 'period_held', 'period_invalid', 'model_not_filled', 'unknown',
] as const;
export type ProblemReason = typeof PROBLEM_REASONS[number];

/** A problem as the screen shows it: the dictionary key, its values, and the English sentence. */
export type RunProblem = { reason: ProblemReason; key: string; values: Record<string, string | number>; text: string };

/** Where the problem happened: a run in this state, or a read or request of the owner (no status). */
export type ProblemContext = { status?: string | null; values?: Record<string, string | number> };

/** The codes that say what happened by themselves. */
const BY_CODE: Readonly<Record<string, ProblemReason>> = Object.freeze({
    rate_limited: 'source_busy',
    source_busy: 'source_busy',
    upstream_unavailable: 'source_unavailable',
    bad_connector: 'source_settings',
    insecure_url: 'source_settings',
    forbidden_host: 'source_settings',
    forbidden: 'source_settings',
    not_found: 'source_settings',
    connection_required: 'connection',
    key_missing: 'key_missing',
    source_gone: 'source_gone',
    warehouse_quota_exceeded: 'quota',
    delete_guard: 'delete_guard',
    file_missing: 'file_missing',
    file_required: 'file_missing',
    header_missing: 'header_missing',
    sheet_missing: 'sheet_missing',
    file_unreadable: 'file_unreadable',
    format_unsupported: 'file_unreadable',
    spreadsheet_too_large: 'file_unreadable',
    too_many_attempts: 'too_many_attempts',
    max_run_time: 'too_long',
    load_failed: 'load_failed',
    job_failed: 'load_failed',
    kind_unknown: 'load_failed',
    warehouse_off: 'warehouse_off',
    warehouse_consent_required: 'consent',
    app_gone: 'app_gone',
    owner_inactive: 'owner_inactive',
    capability_off: 'capability_off',
    engine_pg_required: 'engine',
    awaiting_confirmation: 'unconfirmed',
    source_unconfirmed: 'unconfirmed',
    needs_owner_confirmation: 'unconfirmed',
    source_paused: 'paused',
    source_in_use: 'source_in_use',
    source_not_ready: 'settings_invalid',
    reason_required: 'reason_required',
    remove_refused: 'remove_refused',
    save_refused: 'save_refused',
    // A request on a source another tab removed meanwhile.
    source_not_found: 'source_removed',
    // A database source (databaseSource.mts, integrations/postgresSourceClient.mts): the sentences of ours.
    connection_unavailable: 'connection',
    connection_moved: 'connection',
    login_failed: 'access_denied',
    connect_failed: 'unreachable',
    host_unresolved: 'unreachable',
    host_refused: 'database_server',
    host_private: 'database_server',
    database_not_found: 'database_missing',
    database_incomplete: 'database_incomplete',
    database_columns_missing: 'database_unreadable',
    relation_unreadable: 'database_unreadable',
    statement_timeout: 'timeout',
    read_too_large: 'too_large',
    read_failed: 'source_failed',
    // The refresh of a model table (refreshRun.mts) and its access (modelAccess.mts).
    keys_not_unique: 'keys_not_unique',
    swap_held: 'swap_held',
    swap_busy: 'swap_busy',
    model_changed: 'model_changed',
    refresh_timeout: 'refresh_timeout',
    refresh_failed: 'refresh_failed',
    recipe_invalid: 'recipe_invalid',
    model_gone: 'model_gone',
    model_access_confirm: 'model_access_confirm',
    check_held: 'check_held',
    check_warned: 'check_warned',
    join_not_unique: 'join_not_unique',
    held_gone: 'held_gone',
    role_not_proven: 'role_not_proven',
    model_fields_in_use: 'model_fields_in_use',
    refresh_busy: 'refresh_busy',
    erased_meanwhile: 'erased_meanwhile',
    // A period rebuilt (refreshRun.mts refreshPeriod, periodRebuild.mts).
    check_held_period: 'period_held',
    period_invalid: 'period_invalid',
    table_not_filled: 'model_not_filled',
});

/**
 * The start of the sentence of counts that the comparison of a changed recipe holds rows with
 * (goLive/recipeReconcile.mts reconcileText): our own words, so the counts are read back from it.
 */
export const RECIPE_SHIFT_LEAD = 'The changed recipe gives ';

/** Rows a changed recipe held (`check_held` with the sentence of counts): its class and counts, else null. */
function recipeShiftOf(code: string, message: string): { reason: ProblemReason; values: Record<string, number> } | null {
    if (code !== 'check_held' || !message.startsWith(RECIPE_SHIFT_LEAD)) return null;
    const counts = message.slice(RECIPE_SHIFT_LEAD.length).split('.')[0].split(' ')
        .map((w) => (w.endsWith(',') ? w.slice(0, -1) : w))
        .filter((w) => w !== '' && Number.isInteger(Number(w)))
        .map(Number);
    if (counts.length >= 4) return { reason: 'recipe_shifted', values: { rowsNext: counts[0], rowsLive: counts[1], shifted: counts[2], groups: counts[3] } };
    return counts.length >= 2 ? { reason: 'recipe_rows_shifted', values: { rowsNext: counts[0], rowsLive: counts[1] } } : null;
}

/** The codes of a read that failed upstream: what the source answered is in the text. */
const READ_FAILED = new Set(['connector_failed', 'source_read_failed']);

/** While its run is queued, a source that asked to wait is asked again by itself. */
const RETRIES: Readonly<Partial<Record<ProblemReason, ProblemReason>>> = Object.freeze({ source_busy: 'source_busy_retry', source_unavailable: 'source_unavailable_retry' });

/** The connector's own failure texts (appStudio/connectors/runners.js); nothing else is read. */
const FETCH_FAILED = 'connector fetch failed (';

/** The answer a connector's text names: "connector fetch failed (404)" gives "404", "(timeout)" gives "timeout". */
function answerIn(message: string): string | null {
    const at = message.indexOf(FETCH_FAILED);
    if (at < 0) return null;
    const end = message.indexOf(')', at);
    return end < 0 ? null : message.slice(at + FETCH_FAILED.length, end).trim();
}

function reasonOfStatus(status: number): ProblemReason {
    if (status === 401 || status === 403 || status === 407) return 'access_denied';
    if (status === 404 || status === 410) return 'address_not_found';
    if (status === 408) return 'timeout';
    if (status === 429) return 'source_busy';
    if (status === 502 || status === 503 || status === 504) return 'source_unavailable';
    if (status >= 500) return 'source_error';
    return 'request_refused';
}

/** What a source's answer says, from the connector's own text; null when the text is not the connector's. */
function reasonOfText(message: string): { reason: ProblemReason; status?: number } | null {
    const answer = answerIn(message);
    const status = answer !== null && answer.length === 3 ? Number(answer) : NaN;
    if (Number.isInteger(status) && status >= 400 && status <= 599) return { reason: reasonOfStatus(status), status };
    if (answer === 'timeout') return { reason: 'timeout' };
    if (answer === 'unreachable' || answer === 'no response') return { reason: 'unreachable' };
    if (message.includes('connector response too large')) return { reason: 'too_large' };
    if (message.includes('connector response was not JSON')) return { reason: 'not_data' };
    return null;
}

function reasonOf(code: string, message: string): { reason: ProblemReason; status?: number } {
    if (Object.hasOwn(BY_CODE, code)) return { reason: BY_CODE[code] };
    const read = reasonOfText(message);
    if (read) return read;
    if (READ_FAILED.has(code)) return { reason: 'source_failed' };
    if (code.startsWith('file_') || code.startsWith('spreadsheet_')) return { reason: 'file_unreadable' };
    return { reason: 'unknown' };
}

let english: Record<string, string> | null = null;
const englishOf = (key: string): string => {
    english ??= nodeRequire('../../i18n/defaults/en/studio_warehouse.js') as Record<string, string>;
    return english[key] ?? '';
};

function problemOf(reason: ProblemReason, values: Record<string, string | number>): RunProblem {
    const key = `studio_warehouse.problem.${reason}`;
    return { reason, key, values, text: englishOf(key).replace(/\{(\w+)\}/g, (all, name: string) => (Object.hasOwn(values, name) ? String(values[name]) : all)) };
}

/**
 * The problem of a run in the state `ctx.status` (or of a refused read or request, without one) with
 * this code and text; null when it has neither, or when the run is loading now.
 */
export function runProblem(code: string | null | undefined, message: string | null | undefined, ctx: ProblemContext = {}): RunProblem | null {
    if (ctx.status === 'running') return null;
    if (ctx.status === 'cancelled') return problemOf('cancelled', {});
    const c = typeof code === 'string' ? code : '';
    const m = typeof message === 'string' ? message : '';
    if (!c && !m) return null;
    const shift = recipeShiftOf(c, m);
    if (shift) return problemOf(shift.reason, shift.values);
    const found = reasonOf(c, m);
    let reason = found.reason;
    if (ctx.status === 'queued') reason = RETRIES[reason] ?? reason;
    // A read or request of the owner (no run): nothing loaded, so an unknown failure is a read that failed.
    if (!ctx.status && reason === 'unknown') reason = 'source_failed';
    return problemOf(reason, { ...(found.status ? { status: found.status } : {}), ...(ctx.values ?? {}) });
}

/**
 * The problem of a refused request by its code alone (a gate, a missing connection, a source in use),
 * with the values its sentence names; null for a code no class knows (the request's own message stays).
 */
export function refusalProblem(code: string | null | undefined, values: Record<string, string | number> = {}): RunProblem | null {
    if (typeof code !== 'string' || !Object.hasOwn(BY_CODE, code)) return null;
    return problemOf(BY_CODE[code], values);
}

/** The sentence of what went wrong in a run, for the builder's tools and the MCP surface; null when nothing did. */
export function problemSentence(run: { status?: unknown; errorCode?: unknown; error?: unknown }): string | null {
    const str = (v: unknown): string | null => (typeof v === 'string' ? v : null);
    return runProblem(str(run.errorCode), str(run.error), { status: str(run.status) })?.text ?? null;
}

/**
 * What the run log keeps of a failure's text: the connector's own words about the source's answer
 * ("connector fetch failed (404)", which the problem is read from), or the English sentence of the
 * code. Never the rest of an exception's message, which may quote what a source sent back.
 */
export function runLogError(code: string, message: unknown): string {
    const text = typeof message === 'string' ? message : '';
    const read = reasonOfText(text);
    if (read?.status) return `${FETCH_FAILED}${read.status})`;
    if (read?.reason === 'timeout') return `${FETCH_FAILED}timeout)`;
    if (read?.reason === 'unreachable') return `${FETCH_FAILED}unreachable)`;
    if (read?.reason === 'too_large') return 'connector response too large';
    if (read?.reason === 'not_data') return 'connector response was not JSON';
    return runProblem(code, '', { status: 'failed' })?.text || 'The load failed.';
}

/** A run of the run log with its problem beside its code and text. */
export function withProblem<R extends { status?: string; errorCode: string | null; error: string | null }>(run: R): R & { problem: RunProblem | null } {
    return { ...run, problem: runProblem(run.errorCode, run.error, { status: run.status ?? null }) };
}
