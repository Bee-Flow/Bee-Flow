/** Shared by the desktop and mobile run summaries. No icon or screen dependencies. */

/**
 * What a skip MEANS, per reason code.
 *
 *   configured  the step never ran because someone switched it off. A
 *               configuration fact. Grey, always: colouring it would put
 *               every automation that has one disabled node permanently on
 *               amber, and a warning that is always on is not a warning.
 *   no_work     the step ran and had nothing to do — an empty summary, a
 *               source list that did not resolve, a column that is not
 *               there. An OUTCOME, and the one the run view should show in
 *               amber: it used to pass as a green success with an empty
 *               result, which is how an automation could report "done" for
 *               weeks while writing nothing.
 *   pinned      not a skip at all in the UI — the step was replaced by
 *               frozen data and gets its own status. Listed so this table
 *               covers every code the runner can emit.
 *
 * These are the codes `server/core/automationRunner/*` sets as
 * `skippedReason`; execCollections.js calls them "the stable code tests and
 * run-history facets match on", which is exactly what makes them safe to key
 * a colour off. The runner's English sentence on `output.skipped` is NOT
 * consulted — a colour decided by parsing prose breaks the first time the
 * sentence is reworded or translated.
 */
export type SkipGroup = 'configured' | 'no_work' | 'pinned';

/** A recorded run-step row, as much of it as this module reads. */
export interface RunStepLike {
    status?: string | null;
    /** The runner's code. Legacy rows may not have one. */
    skippedReason?: string | null;
    output?: unknown;
}

export const SKIP_REASONS: Readonly<Record<string, SkipGroup>> = Object.freeze({
    // execution.js — the two "this step is not meant to run" cases.
    disabled: 'configured',
    note: 'configured',
    parallel_answered: 'configured', // another branch supplied the requested first result
    // execCollections.js / execFlow.js — a bound list that did not resolve,
    // or a field no item carries.
    arrayref_unresolved: 'no_work',
    overref_unresolved: 'no_work',
    aggregate_field_absent: 'no_work',
    summarize_field_absent: 'no_work',
    flatten_no_match: 'no_work', // a flatten whose inner list is on none of the outer items
    // execDateTime.js
    datetime_unresolved_input: 'no_work',
    // execDatatable.js
    datatable_column_unknown: 'no_work',
    datatable_filter_unresolved: 'no_work',
    datatable_values_unresolved: 'no_work',
    table_source_unresolved: 'no_work', // execTable.js
    // execKnowledgeWrite.js
    knowledge_write_empty: 'no_work',
    knowledge_write_no_kb: 'no_work',
    knowledge_write_too_long: 'no_work',
    knowledge_write_refused: 'no_work',
    kb_query_log_no_kb: 'no_work',
    kb_query_log_unavailable: 'no_work',
    // execOutbound.js — a notification whose only channel was email, and the
    // mail was not sent (runNotifications.js emailSkipOf).
    no_service_email: 'no_work',
    no_owner_email: 'no_work',
    not_sent: 'no_work',
    // Dry runs (execCode.js, execIntegrationAction.js, execNotification.js,
    // parseJsonSource.js): a check that would fail live, or a step whose
    // input the dry run made up itself. Amber: the step did not do its work.
    would_fail_live: 'no_work',
    synthetic_input: 'no_work',
    synthetic_source: 'no_work',
    // execution.js — recorded as its own status by runDag, never as 'skipped'.
    pinned: 'pinned',
});

/**
 * Read a table entry only when the table itself declares it.
 *
 * `'constructor' in ALIASES` and `TABLE['__proto__']` are both TRUE of every
 * object literal, so a plain lookup answers a question about Object.prototype
 * rather than about statuses: `tokenFor('constructor')` used to return
 * undefined (the alias branch was taken, and there is no such alias), and the
 * first call site to read `.solid` off it threw — from a function whose whole
 * contract is that it never does. Not reachable from today's server enum;
 * reachable the moment a status word comes from a URL, a saved filter or a
 * pasted definition.
 */
export function own<T>(table: Readonly<Record<string, T>>, key: string): T | undefined {
    return Object.prototype.hasOwnProperty.call(table, key) ? table[key] : undefined;
}

/**
 * Which group a recorded skip belongs to, or null when the row cannot say.
 *
 * Prefer the stored code. Older rows use the shape of their output:
 *   - `output.disabled === true` is what execution.js emits for a switched-off
 *     step, and only for that;
 *   - `output.skipped` is a string on every one of the fifteen `no_work` codes
 *     and on none of the others (each exec module builds it through its own
 *     `skipped()` helper, which puts the code top-level and the sentence
 *     there). Its PRESENCE is the signal; its text is never inspected.
 * Anything else is unknown, and an unknown skip stays grey.
 */
export function skipGroupOfStep(step: RunStepLike | null | undefined): SkipGroup | null {
    const reason = step?.skippedReason;
    const known = reason ? own(SKIP_REASONS, String(reason).toLowerCase()) : undefined;
    if (known) return known;
    const output = step?.output;
    if (output && typeof output === 'object') {
        const shape = output as { disabled?: unknown; skipped?: unknown };
        if (shape.disabled === true) return 'configured';
        if (typeof shape.skipped === 'string' && shape.skipped.trim()) return 'no_work';
    }
    return null;
}

export function skippedAction(step: RunStepLike & { dataHidden?: boolean }): boolean {
    return step.status === 'skipped' && !step.dataHidden && step.skippedReason !== 'knowledge_write_empty'
        && skipGroupOfStep(step) === 'no_work';
}
