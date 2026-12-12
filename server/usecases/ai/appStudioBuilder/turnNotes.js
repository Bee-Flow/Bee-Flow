// @typecheck strict
/**
 * App Studio Builder — the machine notes folded into the single user message
 * each turn: the live draft state, the approved plan, the planMode directive,
 * and the editor context (what the user is looking at).
 *
 * They live in the USER message rather than the system prompt on purpose —
 * the system prefix has to stay byte-stable across turns for the provider
 * prompt caches (see the cache-discipline note on appStudioBuilder.js). Each
 * one is stamped with its prefix from ./turnLoop so sanitizeHistory can strip
 * it again next turn.
 */

const { renderDraftState } = require('../../../appStudio/builderPrompt');
const {
    APPROVED_PLAN_PREFIX, PLAN_POLICY_PREFIX, WORK_MODE_PREFIX, DRAFT_STATE_PREFIX, EDITOR_CONTEXT_PREFIX,
} = require('./turnLoop');
const { workModeDirective, questionStatusNote } = require('./workMode.mts');

/**
 * The approved plan, re-rendered as a machine message every turn until finalize.
 * `toolset` 'core' (the small-band menu) names only the tools that menu has.
 * @param {unknown} plan
 * @param {{ toolset?: 'core'|'full' }} [opts]
 */
function renderApprovedPlanNote(plan, { toolset = 'full' } = {}) {
    // The look was approved with the rest: say so only when the plan carries one.
    const design = plan && typeof plan === 'object' && /** @type {{ design?: unknown }} */ (plan).design
        ? ' Its `design` is the look the user approved: set it with app_set_theme before the first component and carry out every signature move.'
        : '';
    return `${APPROVED_PLAN_PREFIX}\nThe user approved this plan — build exactly it (do not re-propose). Announce each phase with app_mark_phase as you start it.${design}${redesignClause(plan, toolset)}\n${JSON.stringify(plan)}`;
}

/**
 * Said only for a plan that regroups existing screens (`moves`) or describes a picture the user
 * attached (`imageNotes`); '' otherwise, so every other plan note keeps its bytes.
 * @param {unknown} plan
 * @param {'core'|'full'} toolset
 */
function redesignClause(plan, toolset) {
    if (!plan || typeof plan !== 'object') return '';
    const p = /** @type {{ screens?: unknown, imageNotes?: unknown }} */ (plan);
    const moves = Array.isArray(p.screens) && p.screens.some((s) => s && typeof s === 'object' && Array.isArray(/** @type {{ moves?: unknown }} */ (s).moves));
    const notes = typeof p.imageNotes === 'string' && p.imageNotes;
    // The small-band menu has neither app_screenshot nor app_wrap_nodes.
    const carryOut = toolset === 'core'
        ? 'carry them out with app_move_node, not with the stylesheet.'
        : 'shoot each screen first (app_screenshot), then carry them out with app_wrap_nodes / app_move_node, not with the stylesheet.';
    return `${moves ? ` The screens' \`moves\` are the regrouping the user approved: ${carryOut}` : ''}`
        + `${notes ? ' Its `imageNotes` say what the picture the user attached showed; the picture itself is no longer here.' : ''}`;
}

/**
 * planMode directive (only when non-'auto'); null for 'auto' (system-prompt policy applies).
 * @param {string|null|undefined} mode
 */
function renderPlanPolicyNote(mode) {
    if (mode === 'always') return `${PLAN_POLICY_PREFIX}\nPropose a build plan with app_propose_plan before building anything this turn.`;
    if (mode === 'never') return `${PLAN_POLICY_PREFIX}\nDo NOT propose a plan — build the app directly with the tools.`;
    return null;
}

/**
 * The work mode's directive plus what became of the last question card, as one
 * machine note (workMode.mts); null when the turn has no work mode.
 * @param {{ mode: import('./workMode.mts').WorkMode, approved: boolean, fresh: boolean, closed: boolean, toolset?: 'core'|'full' }|null|undefined} state
 * @param {{ priorQuestions?: unknown, message?: unknown }} [opts]
 */
function renderWorkModeNote(state, { priorQuestions = null, message = '' } = {}) {
    if (!state) return null;
    const status = questionStatusNote({ prior: priorQuestions, answeredText: message, mode: state.mode, approved: state.approved });
    return [WORK_MODE_PREFIX, workModeDirective(state), status].filter(Boolean).join('\n');
}

/**
 * @param {import('../../../appStudio/builderTools').AppDef} def
 * @param {Partial<import('../../../appStudio/builderTools').BuilderDraft>} [draftWrap]
 */
function renderDraftStateNote(def, draftWrap = {}) {
    return `${DRAFT_STATE_PREFIX}\n${renderDraftState(def, {
        dataModel: draftWrap.dataModel,
        datasets: draftWrap.datasetIds,
        rowCounts: draftWrap.rowCounts,
        linkedTables: draftWrap.linkedTables || null,
    })}`;
}

// ── Editor context — whitelisted, bounded projection of body.context ──

/**
 * `kind` says what a drafted request points at (a node, an action, a test, a measure); `testId` names
 * the test, `measureId` the measure, `sourceId` the source, `filePath` the code file.
 * @typedef {{ screenId?: string, nodeId?: string, boundTableId?: string, templateId?: string, actionId?: string, event?: string, kind?: string, testId?: string, measureId?: string, sourceId?: string, filePath?: string, selectedNodeIds?: string[] }} EditorContext
 */

/** @type {Array<'screenId'|'nodeId'|'boundTableId'|'templateId'|'actionId'|'event'|'kind'|'testId'|'measureId'|'sourceId'>} */
const CONTEXT_STRING_KEYS = ['screenId', 'nodeId', 'boundTableId', 'templateId', 'actionId', 'event', 'kind', 'testId', 'measureId', 'sourceId'];
const MAX_SELECTED_NODE_IDS = 20;
const MAX_CONTEXT_ID_LEN = 64;
const MAX_CONTEXT_PATH_LEN = 200;

/**
 * Whitelist + bound the client's editor context; null when nothing usable.
 * @param {Record<string, unknown>|null|undefined} raw
 * @returns {EditorContext|null}
 */
function sanitizeEditorContext(raw) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
    /** @type {EditorContext} */
    const out = {};
    for (const key of CONTEXT_STRING_KEYS) {
        const v = raw[key];
        if (typeof v === 'string' && v && v.length <= MAX_CONTEXT_ID_LEN) out[key] = v;
    }
    // A code file's path is longer than an id; it is shown as text, never used as a key.
    if (typeof raw.filePath === 'string' && raw.filePath && raw.filePath.length <= MAX_CONTEXT_PATH_LEN) out.filePath = raw.filePath;
    if (Array.isArray(raw.selectedNodeIds)) {
        const ids = raw.selectedNodeIds
            .filter((v) => typeof v === 'string' && v && v.length <= MAX_CONTEXT_ID_LEN)
            .slice(0, MAX_SELECTED_NODE_IDS);
        if (ids.length) out.selectedNodeIds = ids;
    }
    return Object.keys(out).length ? out : null;
}

/**
 * @param {EditorContext|null|undefined} context
 */
function renderEditorContextNote(context) {
    if (!context) return null;
    const lines = [EDITOR_CONTEXT_PREFIX];
    if (context.screenId) lines.push(`open screen: ${context.screenId}`);
    if (context.selectedNodeIds) lines.push(`selected component(s): ${context.selectedNodeIds.join(', ')}`);
    if (context.nodeId) lines.push(`focused component: ${context.nodeId}`);
    // "Change with AI" in the inspector: the action behind the sentence the person wants changed, and its event slot.
    if (context.actionId) lines.push(`action to change: ${context.actionId}`);
    if (context.event) lines.push(`event slot to change: ${context.event}`);
    // "Bewerken" in the Tests view: the test the request is about (app_list_tests reads it).
    if (context.testId) lines.push(`test to change: ${context.testId} (read it with app_list_tests; a change of what it expects is app_propose_expectation)`);
    // "Bewerken" on a measure in the data view: the measure the request is about.
    if (context.measureId) lines.push(`measure to change: ${context.measureId} (app_get_data_model lists it; change it with app_upsert_measure, check it with app_query_measures)`);
    // "Bewerken" on a code file in the Code panel: the file the request is about.
    if (context.filePath) lines.push(`code file to change: ${context.filePath} (read it with app_code_read, change it with app_code_write, then app_code_build)`);
    // "Bewerken" in the source panel: the source the request is about.
    if (context.sourceId) lines.push(`source to change: ${context.sourceId} (app_get_data_model { view: "object", object } shows it; look with app_inspect_source, change it with app_upsert_source, try it with app_run_data_job { mode: "trial" })`);
    if (context.boundTableId) lines.push(`data table in view: ${context.boundTableId}`);
    if (context.templateId) lines.push(`started from template: ${context.templateId}`);
    lines.push('When the user says "this"/"here", they most likely mean the ids above.');
    return lines.join('\n');
}

module.exports = {
    renderApprovedPlanNote,
    renderPlanPolicyNote,
    renderWorkModeNote,
    renderDraftStateNote,
    sanitizeEditorContext,
    renderEditorContextNote,
};
