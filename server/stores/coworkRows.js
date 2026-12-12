// @typecheck strict
/**
 * Cowork store: how a row becomes an object and a new item becomes INSERT
 * parameters. Pure functions, split from coworkStore.js, which re-exports
 * deriveProducedOutput.
 */

/** What starts an event-triggered item: the provider event and the filter of the automation app-event trigger. */
/** @typedef {{ provider: string, event: string, filter?: Record<string, unknown> | null }} EventTrigger */

/**
 * A JSON column back to a value; `fallback` when it does not parse. The caller
 * names the shape through the type of `fallback`.
 * @template T
 * @param {string | T} str
 * @param {T} fallback
 * @returns {T}
 */
function safeParseJSON(str, fallback) {
    if (Array.isArray(str)) return /** @type {T} */ (str);
    try { return JSON.parse(/** @type {string} */ (str)); } catch (_) { return fallback; }
}

const { setupViewOf } = require('./coworkSetup.mts');
const { isOver } = require('./coworkClock.mts');

/** @type {string[] | null} */
const NO_LIST = null;
/** @type {EventTrigger | null} */
const NO_TRIGGER = null;

/** @param {DbRow.CoworkSchedules | null} r */
function rowToSchedule(r) {
    if (!r) return null;
    return {
        id: r.id,
        userId: r.user_id,
        title: r.title,
        prompt: r.prompt,
        repeatInterval: r.repeat_interval,
        daysOfWeek: r.days_of_week ? safeParseJSON(r.days_of_week, NO_LIST) : null,
        timeOfDay: r.time_of_day || null,
        nextRunAt: r.next_run_at ? new Date(r.next_run_at).toISOString() : null,
        lastRunAt: r.last_run_at ? new Date(r.last_run_at).toISOString() : null,
        lastResult: r.last_result,
        lastStatus: r.last_status,
        isActive: r.is_active,
        // Why it is off (stores/coworkClock.mts InactiveReason); null while it is on, and for an item that never said.
        inactiveReason: r.is_active ? null : reasonOff(r),
        modelTier: r.model_tier,
        toolsEnabled: safeParseJSON(r.tools_enabled, ['agent_search']),
        // null = no per-item restriction; fall back to the user's workspace list.
        enabledApps: r.enabled_apps ? safeParseJSON(r.enabled_apps, NO_LIST) : null,
        maxResultLength: r.max_result_length,
        runCount: r.run_count,
        timezone: r.timezone,
        // The day of the month it was set to, where that is not the day of its next moment (./coworkClock.mts).
        anchorDay: r.anchor_day ?? null,
        agentId: r.agent_id || null,
        conversationId: r.conversation_id || null,
        // What starts it: 'schedule' (the clock) or 'app_event' (a new mail ...);
        // `trigger` is { provider, event, filter? } for the latter, else null.
        triggerKind: r.trigger_kind || 'schedule',
        trigger: r.trigger_json ? safeParseJSON(r.trigger_json, NO_TRIGGER) : null,
        // A plan (core/cowork/plan): the automation it is made from, and the approved
        // plan a run executes. Both null: the item runs as a prompt or as its agent.
        ...planFieldsOf(r),
        createdAt: r.created_at ? new Date(r.created_at).toISOString() : null,
    };
}

/**
 * Why an item is off. One that runs once and ran is over, also when its row says no more than that it is off.
 * @param {DbRow.CoworkSchedules} r
 */
function reasonOff(r) {
    const iso = (/** @type {Date | string | null} */ at) => (at ? new Date(at).toISOString() : null);
    const over = isOver({
        triggerKind: r.trigger_kind, repeatInterval: r.repeat_interval, daysOfWeek: r.days_of_week ? safeParseJSON(r.days_of_week, NO_LIST) : null,
        nextRunAt: iso(r.next_run_at), lastRunAt: iso(r.last_run_at), inactiveReason: r.inactive_reason,
    });
    return over ? 'ended' : r.inactive_reason || null;
}

/**
 * The plan fields of an item: the automation its plan is made from and the approved plan a run executes (both null:
 * it runs as a prompt or as its agent), how independent it may be, its monthly AI budget in euros, and what its owner
 * chose on its confirmation with where its set-up stands (./coworkSetup.mts; null: nobody set it up that way).
 * @param {DbRow.CoworkSchedules} r
 */
function planFieldsOf(r) {
    const setup = setupViewOf(r.setup_state, r.setup_json);
    return {
        planAutomationId: r.plan_automation_id || null,
        planId: r.plan_id || null,
        // Older versions saved askFirst even when the approval check failed. Preserve that request
        // until the owner explicitly picks a level. The runner refuses a level it cannot honour.
        independence: r.independence || (setup?.askFirst ? 'asks_before_sending' : null),
        monthlyBudget: r.monthly_budget === null || r.monthly_budget === undefined ? null : Number(r.monthly_budget),
        setup,
        planBriefHash: r.plan_brief_hash || null,
    };
}

/** @param {DbRow.CoworkRuns | null} r */
function rowToRun(r) {
    if (!r) return null;
    return {
        id: r.id,
        scheduleId: r.schedule_id,
        userId: r.user_id,
        status: r.status,
        triggerKind: r.trigger_kind,
        triggerRef: r.trigger_ref ?? null,
        startedAt: r.started_at ? new Date(r.started_at).toISOString() : null,
        finishedAt: r.finished_at ? new Date(r.finished_at).toISOString() : null,
        durationMs: r.duration_ms,
        result: r.result,
        error: r.error,
        // CW-13. Three values, not two: true (something came out), false
        // (successful, nothing to report) and null (row from before the column — not
        // measured). null must NEVER be read as false.
        producedOutput: (r.produced_output === null || r.produced_output === undefined)
            ? null
            : !!r.produced_output,
        // The conversation the run wrote into (an agent run), opened from the run.
        conversationId: r.conversation_id ?? null,
        // An answered review starts a follow-up: the run it continues, and how many answers deep it is.
        parentRunId: r.parent_run_id ?? null,
        followupDepth: r.followup_depth ?? 0,
        mailSubject: r.mail_subject ?? null,
        review: reviewOf(r),
        // Names, outcomes and counts only (core/cowork/runActivity.mts); null for a run from before it was kept.
        activity: r.activity_json ? safeParseJSON(r.activity_json, NO_ACTIVITY) : null,
        // The approved plan this run followed (stores/coworkPlans.mts); null for a prompt or agent run.
        planId: r.plan_id ?? null,
        // Where a plan run failed (core/cowork/runOutcome.mts stepFailedFactsOf): step ids and a code, for the
        // Overview's plain sentence. Only on a run that failed at a step.
        ...failureOf(r.outcome_json),
        // How it really ended, as a code and the step it is about (cowork_runs.outcome_json); null when none was kept.
        outcome: outcomeOf(r.outcome_json),
        // run_context_json is deliberately not here: it is the server's, for a follow-up run.
    };
}

/**
 * The step a plan run failed at, as `{ failure }`, or nothing.
 * @param {unknown} json
 * @returns {{ failure?: { stepId: string, errorClass: string | null, sourceStepId: string | null } }}
 */
function failureOf(json) {
    /** @type {{ kind?: unknown, stepId?: unknown, errorClass?: unknown, sourceStepId?: unknown } | null} */
    let v = null;
    try { v = typeof json === 'string' && json ? JSON.parse(json) : null; } catch { v = null; }
    if (!v || v.kind !== 'step_failed' || typeof v.stepId !== 'string') return {};
    return { failure: { stepId: v.stepId, errorClass: typeof v.errorClass === 'string' ? v.errorClass : null, sourceStepId: typeof v.sourceStepId === 'string' ? v.sourceStepId : null } };
}

/**
 * How a run ended, as its row keeps it: the code (`done`, `nothing_to_do`, `incomplete`, `ai_failed`, `step_failed`)
 * and the step it is about with the step that one reads (ids of the plan; for an incomplete run, of its first list
 * that did not resolve). Null when the row kept no outcome.
 * @param {unknown} json
 * @returns {{ kind: string, stepId: string | null, sourceStepId: string | null } | null}
 */
function outcomeOf(json) {
    /** @type {{ kind?: unknown, stepId?: unknown, sourceStepId?: unknown, unresolved?: unknown } | null} */
    let v = null;
    try { v = typeof json === 'string' && json ? JSON.parse(json) : null; } catch { v = null; }
    if (!v || typeof v.kind !== 'string' || !v.kind) return null;
    /** @type {{ stepId?: unknown, sourceStepId?: unknown }} */
    const at = Array.isArray(v.unresolved) && v.unresolved[0] && typeof v.unresolved[0] === 'object' ? v.unresolved[0] : v;
    return { kind: v.kind, stepId: typeof at.stepId === 'string' ? at.stepId : null, sourceStepId: typeof at.sourceStepId === 'string' ? at.sourceStepId : null };
}

/**
 * What a run did, as core/cowork/runActivity.mts stores it.
 * @typedef {{
 *   tools: Array<{ name: string, app: string | null, ok: number, failed: number, refused: number, reasons: string[] }>,
 *   skills: Array<{ id: string, name: string, how: 'static' | 'activated' }>,
 *   toolCalls: number,
 * }} RunActivity
 */

/** @type {RunActivity | null} */
const NO_ACTIVITY = null;

/**
 * The review a run asked for, and how its owner handled it; null for a run that asked for none.
 * @param {DbRow.CoworkRuns} r
 */
function reviewOf(r) {
    if (!r.review_reason) return null;
    return {
        reason: r.review_reason,
        question: r.review_question ?? null,
        summary: r.review_summary ?? null,
        resolution: r.review_resolution ?? null,
        resolvedBy: r.review_resolved_by ?? null,
        resolvedAt: r.review_resolved_at ? new Date(r.review_resolved_at).toISOString() : null,
    };
}

/**
 * Did this successful run have anything to report? (CW-13)
 *
 * The runner never supplies an empty string to markCompleted: if the model produced
 * no text, aiTaskRunner puts its own marker in its place — one italic line in brackets,
 * `_( … )_`, and nothing more. That is the shape that is recognised here, not the Dutch sentence
 * in it: that text is copy and may change (and be translated) without breaking
 * this inference.
 *
 * Deliberately NO substantive judgement on real results — "short text" or
 * "contains no figures" is an opinion, and that does not belong in a column that is read as
 * a fact. Only empty and the marker count as "nothing".
 *
 * Callers that know for certain (the runner knows whether there was tool output)
 * pass `producedOutput` explicitly; this inference is the answer for whoever does not.
 */
function deriveProducedOutput(/** @type {unknown} */ result) {
    if (result === null || result === undefined) return false;
    const text = String(result).trim();
    if (text === '') return false;
    // Exactly one `_( … )_` block and nothing around it: the "no text result"
    // marker of aiTaskRunner. A real answer that happens to start in italics
    // has text around it and therefore counts as normal.
    if (/^_\([\s\S]*\)_$/.test(text)) return false;
    return true;
}

/**
 * repeat_interval, next_run_at, trigger_kind and trigger_json of a new item. An
 * event-triggered item has no clock: next_run_at and the repeat spec are NULL,
 * which keeps it out of getDueSchedules.
 * @param {NewItem} item
 * @returns {Array<string | null | undefined>}
 */
function clockValues({ repeatInterval, nextRunAt, triggerKind = 'schedule', trigger = null }) {
    if (triggerKind !== 'app_event') return [repeatInterval || null, nextRunAt, 'schedule', null];
    return [null, null, 'app_event', trigger ? JSON.stringify(trigger) : null];
}

/**
 * @typedef {{ title: string, prompt: string, repeatInterval?: string | null, nextRunAt?: string | null, modelTier?: string | null,
 *   timezone?: string | null, toolsEnabled?: string[] | null, agentId?: string | null, daysOfWeek?: string[] | null, timeOfDay?: string | null,
 *   enabledApps?: string[] | null, triggerKind?: string, trigger?: EventTrigger | null }} NewItem
 */

/**
 * The INSERT parameters of a new item, after its id and user id.
 * @param {NewItem} f
 */
function insertValues(f) {
    const [repeatInterval, nextRunAt, triggerKind, triggerJson] = clockValues(f);
    const daysJson = Array.isArray(f.daysOfWeek) && f.daysOfWeek.length > 0 ? JSON.stringify(f.daysOfWeek) : null;
    return [
        f.title, f.prompt, repeatInterval, nextRunAt,
        f.modelTier || 'thinking',
        f.timezone || 'Europe/Amsterdam',
        JSON.stringify(f.toolsEnabled || ['agent_search']),
        f.agentId || null,
        daysJson,
        f.timeOfDay || null,
        Array.isArray(f.enabledApps) ? JSON.stringify(f.enabledApps) : null,
        triggerKind, triggerJson,
    ];
}

/** @type {Record<string, string | {col: string; transform: (value: unknown) => unknown}>} */
const SCHEDULE_FIELDS = {
    title: 'title',
    prompt: 'prompt',
    repeatInterval: 'repeat_interval',
    nextRunAt: 'next_run_at',
    isActive: 'is_active',
    inactiveReason: 'inactive_reason',
    modelTier: 'model_tier',
    timezone: 'timezone',
    toolsEnabled: { col: 'tools_enabled', transform: v => (Array.isArray(v) ? JSON.stringify(v) : v) },
    maxResultLength: 'max_result_length',
    agentId: 'agent_id',
    conversationId: 'conversation_id',
    daysOfWeek: { col: 'days_of_week', transform: v => ((Array.isArray(v) && v.length > 0) ? JSON.stringify(v) : null) },
    timeOfDay: 'time_of_day',
    // An EMPTY list is meaningful here ("this may use nothing"), so unlike
    // daysOfWeek it must survive as '[]' rather than collapse to null.
    enabledApps: { col: 'enabled_apps', transform: v => (Array.isArray(v) ? JSON.stringify(v) : null) },
    triggerKind: 'trigger_kind',
    trigger: { col: 'trigger_json', transform: v => (v && typeof v === 'object' ? JSON.stringify(v) : null) },
    // Needed by the reauth pause: resumeNeedsReauthForUser only matches rows
    // whose last_status is 'needs_reauth', so the pause must be able to set it.
    lastStatus: 'last_status',
    monthlyBudget: 'monthly_budget', // euros a month on AI, null: no limit (core/cowork/runBudget.mts)
};

module.exports = { SCHEDULE_FIELDS, rowToSchedule, rowToRun, deriveProducedOutput, insertValues, safeParseJSON };
