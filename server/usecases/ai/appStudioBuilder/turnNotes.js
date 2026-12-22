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
 * the test, `measureId` the measure, `sourceId` the source, `filePath` the code file; kind
 * `recipeStep`: `tableId` the model table, `stepIndex` the step (from 0) and `stepKind` its kind.
 * `dataView`: the tab of the Data area in front of the person (tables, sources, models, map,
 * variables); a turn there gets the data pack (./dataTurn.mts).
 * @typedef {{ screenId?: string, nodeId?: string, boundTableId?: string, templateId?: string, actionId?: string, event?: string, kind?: string, testId?: string, measureId?: string, sourceId?: string, tableId?: string, stepKind?: string, stepIndex?: number, filePath?: string, selectedNodeIds?: string[], selectedPartId?: string, dataView?: string }} EditorContext
 */

/** @type {Array<'screenId'|'nodeId'|'boundTableId'|'templateId'|'actionId'|'event'|'kind'|'testId'|'measureId'|'sourceId'|'tableId'|'stepKind'|'dataView'>} */
const CONTEXT_STRING_KEYS = ['screenId', 'nodeId', 'boundTableId', 'templateId', 'actionId', 'event', 'kind', 'testId', 'measureId', 'sourceId', 'tableId', 'stepKind', 'dataView'];
const MAX_STEP_INDEX = 999;
const MAX_SELECTED_NODE_IDS = 20;
const MAX_CONTEXT_ID_LEN = 64;
const MAX_CONTEXT_PATH_LEN = 200;

/** A step number from the client: a whole number from 0, or null. @param {unknown} v @returns {number|null} */
function stepIndexOf(v) {
    return typeof v === 'number' && Number.isInteger(v) && v >= 0 && v <= MAX_STEP_INDEX ? v : null;
}

/** @param {EditorContext} out @param {Record<string, unknown>} raw */
function addSelectedParts(out, raw) {
    if (Array.isArray(raw.selectedNodeIds)) {
        const ids = raw.selectedNodeIds
            .filter((v) => typeof v === 'string' && v && v.length <= MAX_CONTEXT_ID_LEN)
            .slice(0, MAX_SELECTED_NODE_IDS);
        if (ids.length) out.selectedNodeIds = ids;
        if (ids.length === 1 && require('../../../shared/appDefinition/visualDesign.mts').visualId(raw.selectedPartId)) {
            out.selectedPartId = raw.selectedPartId;
        }
    }
}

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
    const stepIndex = stepIndexOf(raw.stepIndex);
    if (stepIndex !== null) out.stepIndex = stepIndex;
    addSelectedParts(out, raw);
    return Object.keys(out).length ? out : null;
}

/**
 * The lines about a table: the step of a model table's recipe "Bewerken" in the query editor points at
 * (the table, the step and its kind), the data table in view, the template the app started from. The
 * recipe tools are named only while the menu has them (`recipeTools`).
 * @param {EditorContext} context
 * @param {boolean} recipeTools
 * @returns {string[]}
 */
function tableLines(context, recipeTools) {
    const out = [];
    const at = context.stepIndex ?? 0;
    // The recipe tools read the saved steps from the table id; a column for this step reaches the person as a card in the query editor.
    const recipeHow = recipeTools
        ? `; the recipe tools read the saved steps themselves, never rebuild them: look at the rows after it with app_preview_recipe { tableId: "${context.tableId}", upTo: ${at} }, `
            + `propose a new column after it with app_propose_column { tableId: "${context.tableId}", upTo: ${at}, name, expr } (it shows as a card in the query editor, where the user adds it), `
            + 'save steps with app_set_recipe only when the user asks to save'
        : '';
    if (context.kind === 'recipeStep' && context.tableId) out.push(`recipe step to change: step ${at + 1}${context.stepKind ? ` (${context.stepKind})` : ''} of the model table ${context.tableId} (app_get_data_model { view: "object", object } shows its columns and the kinds of its steps; the step kinds and their columns are in app_inspect_catalog${recipeHow})`);
    if (context.boundTableId) out.push(`data table in view: ${context.boundTableId}`);
    if (context.templateId) out.push(`started from template: ${context.templateId}`);
    return out;
}

/**
 * @typedef {{ recipeTools?: boolean, editableDef?: Record<string, unknown> | null }} NoteOptions
 * @param {string[]} lines @param {EditorContext} context @param {NoteOptions['editableDef']} def
 */
function addSelectionNote(lines, context, def) {
    if (context.selectedNodeIds) lines.push(`selected component(s): ${context.selectedNodeIds.join(', ')}`);
    if (!def || !context.selectedPartId) return;
    const { selectedEditTarget } = require('../../../appStudio/code/visualAssistant.mts');
    const target = selectedEditTarget(def, context.selectedNodeIds?.[0], context.selectedPartId);
    if (!target) return;
    lines.push(`Selected editable part for app_code_component: ${JSON.stringify(target)}. Supply only the requested keys in editPart.patch (text, color, background, fontSize, hidden, event or target). Keep this placement local unless asked to change all placements. For other details read app_code_list with this nodeId and partId first.`);
}

/**
 * @param {EditorContext|null|undefined} context
 * @param {NoteOptions} [opts]  `recipeTools`: the turn's menu has the recipe tools
 */
function renderEditorContextNote(context, { recipeTools = true, editableDef = null } = {}) {
    if (!context) return null;
    const lines = [EDITOR_CONTEXT_PREFIX];
    if (context.screenId) lines.push(`open screen: ${context.screenId}`);
    addSelectionNote(lines, context, editableDef);
    if (context.nodeId) lines.push(`focused component: ${context.nodeId}`);
    // "Bewerken" on a chart, tile or table of a report: the visual itself; its filters, drill and interactions are props of the component.
    if (context.kind === 'visual' && context.nodeId) lines.push(`visual to change: ${context.nodeId} (read it with app_get_node, change it with app_update_component; what it reads is its source, how a click and a drill behave are its interactions, drill and drillTarget props)`);
    // "Change with AI" in the inspector: the action behind the sentence the person wants changed, and its event slot.
    if (context.actionId) lines.push(`action to change: ${context.actionId}`);
    if (context.event) lines.push(`event slot to change: ${context.event}`);
    // "Bewerken" in the Tests view: the test the request is about (app_list_tests reads it).
    if (context.testId) lines.push(`test to change: ${context.testId} (read it with app_list_tests; a change of what it expects is app_propose_expectation)`);
    // "Bewerken" on a measure in the data view: the measure the request is about.
    if (context.measureId) lines.push(`measure to change: ${context.measureId} (app_get_data_model lists it; change it with app_upsert_measure, check it with app_query_measures)`);
    // "Bewerken" on a code file in the Code panel: the file the request is about.
    if (context.filePath) lines.push(`code file to change: ${context.filePath} (read with app_code_read, use that version in app_code_edit or app_code_write and check the returned build. If it fails, follow its repairId)`);
    // "Bewerken" in the source panel: the source the request is about.
    if (context.sourceId) lines.push(`source to change: ${context.sourceId} (app_get_data_model { view: "object", object } shows it; look with app_inspect_source, change it with app_upsert_source, try it with app_run_data_job { mode: "trial" })`);
    lines.push(...tableLines(context, recipeTools));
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
