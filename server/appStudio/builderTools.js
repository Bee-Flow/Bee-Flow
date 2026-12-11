// @typecheck
/**
 * App Studio builder tools — the function-calling surface the conversational
 * app builder agent uses to mutate a draft app definition.
 *
 * Philosophy mirrors automation/builderTools.js:
 *   - every mutating tool applies a pure op from definitionOps.js, then runs
 *     the result through canonicalizeAppDefinition; the canonical def is kept
 *     in draftWrap.def and every repair the canonicalizer made is surfaced on
 *     the result as `_hints` so the model learns the right shape,
 *   - rejected calls return { error, _fixHint } — they NEVER throw,
 *   - persistDraft() writes through to studio_apps (create on first mutation,
 *     CAS save thereafter) so a page refresh recovers the work.
 *
 * The draft wrapper shared with the route:
 *   { userId, orgId?, appId?, version?, builderSessionId, def, finalized?,
 *     // data side (loaded per turn by the route; mutated by the data tools):
 *     dataModel?, dataModelVersion?, rowCounts? (keyed by TABLE ID),
 *     datasetIds? ([{ id, name }]),
 *     // set by the route for app_screenshot (wording + per-turn cap):
 *     modelSupportsVision?, _screenshotsThisTurn? }
 */

'use strict';

// The tool implementations live in ./builderTools/ by family (mirrors
// automation/builderTools/ and builderPrompt/); this facade keeps the module
// path, the dispatch table and the exact public surface.
const { newId } = require('./componentSpecs');
const { TOOL_SCHEMAS } = require('./builderTools/schemas');
const {
    NODE_LOGIC_FIELDS,
    NODE_AUTHORABLE_FIELDS,
    normalizeLogicValue,
    normalizeComputed,
    normalizeValidations,
    normalizeNodeField,
} = require('./builderTools/shared');
const {
    applySetMeta, applySetTheme, applySetNavGroups,
    applyAddScreen, applyUpdateScreen, applyRemoveScreen, applyAddSection, applyUpdateSection,
    applyAddComponents, applyUpdateComponentTool, applyMoveNode, applyRemoveNode,
    applySetActionTool, applyRemoveAction, applyBindActionTool,
    applySetVariables, applySetPublicAccess,
    resolveParent, buildComponentNode, readBatchArg, runPatchBatch, COMPONENT_ENTRY_KEYS,
} = require('./builderTools/definitionTools');
const {
    persistDataModel,
    applyUpsertTable, applyRemoveTable, applySetRoles,
    applySeedRecords, applyUpsertDataset,
    applyGetDataModel, applyListConnectors, applyListDocuments, applyQueryData,
    mergeTableOp, findTableRefs, rowCountsById, MAX_QUERY_LIMIT,
} = require('./builderTools/dataTools');
const {
    applyDryRun, applyAppScreenshot, applyGetDraft, applyFindNodes, applyInspectCatalog,
    applyListAutomations, applyInspectAutomation,
    automationSummaryRow, MAX_SCREENSHOTS_PER_TURN,
} = require('./builderTools/inspectionTools');
const { applyGetNode } = require('./builderTools/getNodeTool');
const { applyGetAction } = require('./builderTools/getActionTool.mts');
const { applyUpdateRecords } = require('./builderTools/updateRecordsTool.mts');
const { boundPlanArtifact, applyProposePlan, applyMarkPhase, PLAN_LIMITS } = require('./builderTools/planTools');
const { applyListTemplates, applyApplyTemplate, applySaveAsTemplate, isFreshDraft } = require('./builderTools/templateTools');
const { applyFinalize, persistDraft: persistDraftOnce } = require('./builderTools/persistence');
const definitionRebase = require('./builderTools/definitionRebase.mts');
const { applyLinkDatatable } = require('./builderTools/linkTools');
const { applySetMailboxHook } = require('./builderTools/mailboxHookTool');
const { noteRepeatedRejection, isRepeat } = require('../core/llm/toolCallHygiene');
const { applyPatchOps } = require('../core/llm/suggestedPatch');

// ── Mutation bookkeeping ─────────────────────────────────────────────

const MUTATING_TOOLS = new Set([
    'app_set_meta', 'app_set_theme', 'app_set_nav_groups',
    'app_add_screen', 'app_update_screen', 'app_remove_screen',
    'app_add_section', 'app_update_section', 'app_add_components', 'app_update_component',
    'app_move_node', 'app_remove_node',
    'app_set_action', 'app_remove_action', 'app_bind_action',
    'app_upsert_table', 'app_link_datatable', 'app_remove_table', 'app_set_roles',
    'app_seed_records', 'app_update_records', 'app_upsert_dataset', 'app_set_variables',
    'app_set_public_access', 'app_set_mailbox_hook',
]);

// The subset of MUTATING_TOOLS that mutates the DATA side (model / rows /
// datasets / roles) — after any of these succeeds the route emits a
// `data_model` SSE event so the editor's table/dataset/role caches refresh.
const DATA_MODEL_TOOLS = new Set([
    'app_upsert_table', 'app_link_datatable', 'app_remove_table', 'app_set_roles',
    'app_seed_records', 'app_update_records', 'app_upsert_dataset', 'app_set_mailbox_hook',
]);

// The subset of MUTATING_TOOLS that writes rows (or nothing) and never the definition: no draft
// is saved after one, so a long call never puts the definition it loaded back over a newer one.
const ROWS_ONLY_TOOLS = new Set();

// A registry tool (builderTools/tools/<name>.js) joins the sets by its own flags.
const { registryTools, registryTool, registryToolRebase } = require('./builderTools/toolRegistry.mts');
for (const tool of registryTools()) {
    if (tool.mutating) MUTATING_TOOLS.add(tool.name);
    if (tool.dataModel) DATA_MODEL_TOOLS.add(tool.name);
    if (tool.rowsOnly) ROWS_ONLY_TOOLS.add(tool.name);
}

// The registry's rule for data tools (toolRegistry.mts REBASE_RULE), declared here for the base
// menu: how each base tool that writes the data side keeps both sides' work when a save finds a
// newer version. 'rebase': it passes a rebase to persistDataModel; otherwise the key of its
// exemption in REBASE_EXEMPTIONS. builderTools/rebaseRule.test.js holds every data tool to it.
/** @type {Readonly<Record<string, 'rebase' | import('./builderTools/toolRegistry.mts').RebaseExemption>>} */
const BASE_DATA_TOOL_REBASE = Object.freeze({
    app_upsert_table: 'rebase',
    app_link_datatable: 'rebase',
    app_remove_table: 'rebase',
    app_set_roles: 'rebase',
    app_set_mailbox_hook: 'rebase',
    app_seed_records: 'rows',
    app_update_records: 'rows',
    app_upsert_dataset: 'datasets',
});

/**
 * How the tool `name` keeps both sides' work when a save finds a newer version: 'rebase', the key
 * of its exemption, or null when it declares neither.
 * @param {string} name
 */
function dataToolRebase(name) {
    return Object.hasOwn(BASE_DATA_TOOL_REBASE, name) ? BASE_DATA_TOOL_REBASE[name] : registryToolRebase(name);
}

/**
 * Whether the draft is saved after a successful call of `name` (the route, the confirm card and
 * MCP all ask this).
 * @param {string} name
 */
function savesDraftAfter(name) {
    return MUTATING_TOOLS.has(name) && !ROWS_ONLY_TOOLS.has(name);
}

// ── Dispatcher ───────────────────────────────────────────────────────

/**
 * Apply one builder tool call against the draft. Returns a small JSON report
 * (the `tool` message back to the LLM and the SSE tool_call summary source).
 * Mutating results carry `_hints` (canonicalize repairs); rejects carry
 * { error, _fixHint } and never throw.
 */
// The generic "never invent ids" hint is stamped ONLY on an id-lookup failure.
// Stamped on every error, it would steer the model toward re-reading ids even for
// "fields must be a non-empty array" or "this table is linked", where the fix is
// somewhere else (the automation builder dropped the same blanket stamp for the
// same reason).
// Mutating tools the frame-code guard leaves alone: app_edit_react_block refuses by itself, and
// app_apply_template persists inside the call (its blocks are stored, not drawn, while code is off).
const FRAME_CODE_GUARD_EXEMPT = new Set(['app_edit_react_block', 'app_apply_template']);

const ID_LOOKUP_ERROR_RE = /\bunknown\b[^.]*\b(id|parentId|screenId|sectionId|actionId|nodeId|tableId|datasetId|automationId)\b|does not exist|did you mean/i;

/**
 * A call that changes the definition is logged until the next save lands: a save that finds a
 * newer version applies the logged calls again on it (builderTools/definitionRebase.mts). What
 * the definition was before a mutating call, or null for a call that does not change it.
 * @param {string} name
 * @param {any} draftWrap
 */
function definitionBefore(name, draftWrap) {
    if (!MUTATING_TOOLS.has(name) || !draftWrap || typeof draftWrap !== 'object') return null;
    const def = draftWrap.def;
    if (def === undefined) return null;
    return { def, key: definitionRebase.definitionKey(def), state: definitionRebase.replayState(draftWrap) };
}

/**
 * Log the call when it went through and changed the definition.
 * @param {{ def: unknown, key: string, state: unknown }} before
 * @param {string} name
 * @param {any} callArgs
 * @param {any} draftWrap
 * @param {any} result
 */
function noteIfChanged(before, name, callArgs, draftWrap, result) {
    if (result && typeof result === 'object' && result.error) return;
    if (definitionRebase.definitionKey(draftWrap.def) === before.key) return;
    definitionRebase.noteUnsavedOp(draftWrap, name, callArgs, before.def, before.state);
}

/**
 * The rows of the measure query and of a dataset's preview reach the model through the one helper
 * for app data (warehouse/aiDataPayload.mts); nothing goes out when it cannot run.
 * @param {string} name
 * @param {any} callArgs
 * @param {any} draftWrap
 * @param {any} result
 */
async function shapedForModel(name, callArgs, draftWrap, result) {
    try {
        return await require('./warehouse/aiDataPayload.mts').shapeToolResult(name, callArgs, draftWrap, result);
    } catch (e) {
        return { error: `The rows of ${name} could not be prepared for the AI model: ${e instanceof Error ? e.message : String(e)}` };
    }
}

async function applyToolCall(name, args, draftWrap) {
    if (['app_search_documents','app_read_document'].includes(name)) return require('../core/documents/documentDiscovery').execute(name,args || {},draftWrap);
    if (MUTATING_TOOLS.has(name)) {
        const issue = require('../core/documents/documentDiscovery').inspectBindings(args,draftWrap,'app');
        if (issue) return issue;
    }

    // Rung 2 of the repeat ladder: the call that was just rejected comes back
    // unchanged and the rejection carried its own fix (`_suggestedPatch`) —
    // apply the fix and dispatch that. Measured: the small local model cannot
    // edit one field of a call it already sent. A call the model edited itself
    // no longer matches the signature and is left alone.
    let callArgs = args || {};
    let repaired = null;
    const prev = draftWrap && typeof draftWrap === 'object' ? draftWrap._lastRejected : null;
    if (prev && prev.patch && MUTATING_TOOLS.has(name) && isRepeat(draftWrap, name, args)) {
        const { args: patched, applied } = applyPatchOps(callArgs, prev.patch.ops);
        if (applied.length) { callArgs = patched; repaired = applied; }
    }
    // Code in apps turned off: a call that writes React block code is refused and the draft put
    // back (codePolicy.mts). A template keeps its blocks: they are stored, not drawn.
    const codeGuard = MUTATING_TOOLS.has(name) && !FRAME_CODE_GUARD_EXEMPT.has(name) && draftWrap && typeof draftWrap === 'object'
        ? await require('./codePolicy.mts').frameCodeWriteGuard(draftWrap) : null;
    const before = definitionBefore(name, draftWrap);
    let result;
    try {
        result = await _applyToolCallRaw(name, callArgs, draftWrap);
    } catch (e) {
        result = { error: e.message };
    }
    if (codeGuard) result = codeGuard.settle(draftWrap, result);
    result = await shapedForModel(name, callArgs, draftWrap, result);
    if (before) noteIfChanged(before, name, callArgs, draftWrap, result);
    if (repaired && result && typeof result === 'object' && !result.error) {
        result._autoRepaired = repaired;
        result._hints = [`Your resend was identical, so the fix the error named was applied: ${repaired.join('; ')}. It is built now — do NOT resend it; continue with the next step.`, ...(Array.isArray(result._hints) ? result._hints : [])];
    }
    if (result && typeof result === 'object' && result.error && !result._fixHint
        && ID_LOOKUP_ERROR_RE.test(String(result.error))) {
        result._fixHint = 'Fix the arguments and call the tool again. Ids must come from the draft state / earlier tool results — never invent them.';
    }
    // A rejected call that used an extension item (since 3) carries that item's full catalogue entry.
    require('./builderTools/extensionHints.mts').addExtensionEntries(name, callArgs, result, draftWrap?.def);
    // The same call rejected twice → say so; three times → stop and ask.
    noteRepeatedRejection(name, args, result, draftWrap, { mutating: MUTATING_TOOLS });
    return result;
}

async function _applyToolCallRaw(name, args, draftWrap) {
    switch (name) {
        case 'app_set_meta':          return applySetMeta(draftWrap, args);
        case 'app_set_theme':         return applySetTheme(draftWrap, args);
        case 'app_set_nav_groups':    return applySetNavGroups(draftWrap, args);
        case 'app_add_screen':        return applyAddScreen(draftWrap, args);
        case 'app_update_screen':     return applyUpdateScreen(draftWrap, args);
        case 'app_remove_screen':     return applyRemoveScreen(draftWrap, args);
        case 'app_add_section':       return applyAddSection(draftWrap, args);
        case 'app_update_section':    return applyUpdateSection(draftWrap, args);
        case 'app_add_components':    return applyAddComponents(draftWrap, args);
        case 'app_update_component':  return applyUpdateComponentTool(draftWrap, args);
        case 'app_move_node':         return applyMoveNode(draftWrap, args);
        case 'app_remove_node':       return applyRemoveNode(draftWrap, args);
        case 'app_set_action':        return applySetActionTool(draftWrap, args);
        case 'app_remove_action':     return applyRemoveAction(draftWrap, args);
        case 'app_bind_action':       return applyBindActionTool(draftWrap, args);
        case 'app_upsert_table':      return applyUpsertTable(draftWrap, args);
        case 'app_link_datatable':    return applyLinkDatatable(draftWrap, args);
        case 'app_remove_table':      return applyRemoveTable(draftWrap, args);
        case 'app_set_roles':         return applySetRoles(draftWrap, args);
        case 'app_set_mailbox_hook':  return applySetMailboxHook(draftWrap, args);
        case 'app_set_variables':     return applySetVariables(draftWrap, args);
        case 'app_set_public_access': return applySetPublicAccess(draftWrap, args);
        case 'app_seed_records':      return applySeedRecords(draftWrap, args);
        case 'app_update_records':    return applyUpdateRecords(draftWrap, args);
        case 'app_upsert_dataset':    return applyUpsertDataset(draftWrap, args);
        case 'app_get_data_model':    return applyGetDataModel(draftWrap, args);
        case 'app_list_connectors':   return applyListConnectors(draftWrap);
        case 'app_list_documents':    return applyListDocuments(draftWrap);
        case 'app_list_assets':       return require('./builderTools/assetTools.mts').applyListAssets(draftWrap);
        case 'app_query_data':        return applyQueryData(draftWrap, args);
        case 'app_dry_run':           return applyDryRun(draftWrap, args);
        case 'app_screenshot':        return applyAppScreenshot(draftWrap, args);
        case 'app_get_draft':         return applyGetDraft(draftWrap, args);
        case 'app_get_node':          return applyGetNode(draftWrap, args);
        case 'app_get_action':        return applyGetAction(draftWrap, args);
        case 'app_find_nodes':        return applyFindNodes(draftWrap, args);
        case 'app_inspect_catalog':   return applyInspectCatalog(args);
        case 'app_list_automations':  return applyListAutomations(draftWrap, args);
        case 'app_inspect_automation': return applyInspectAutomation(draftWrap, args);
        case 'app_propose_plan':      return applyProposePlan(draftWrap, args);
        case 'app_mark_phase':        return applyMarkPhase(draftWrap, args);
        case 'app_list_templates':    return applyListTemplates(draftWrap);
        case 'app_apply_template':    return applyApplyTemplate(draftWrap, args);
        case 'app_save_as_template':  return applySaveAsTemplate(draftWrap, args);
        case 'app_finalize':          return applyFinalize(draftWrap, { rebase: turnRebase(draftWrap) });
        // Route-handled (the builder route keeps the list and emits the plan
        // event); a direct caller gets a plain answer rather than "unknown tool".
        case 'app_set_plan':          return { error: 'app_set_plan is handled by the builder chat — it records your checklist there and does not change the app.' };
        default: {
            // A name the switch does not know may be a registry tool; a base name never reaches here.
            const tool = registryTool(name);
            return tool ? tool.apply(draftWrap, args) : { error: `Unknown app builder tool: ${name}` };
        }
    }
}

/**
 * The turn's rebase of the definition: the calls it has not saved yet, run again on the newer
 * definition a save found (builderTools/definitionRebase.mts).
 * @param {BuilderDraft} draftWrap
 * @returns {import('./builderTools/persistence').PersistRebase}
 */
function turnRebase(draftWrap) {
    return (newerDef) => definitionRebase.replayUnsavedOps(newerDef, draftWrap, _applyToolCallRaw);
}

/**
 * Save the draft (builderTools/persistence.js persistDraft) with the turn's rebase: a save that
 * finds a newer version applies the turn's unsaved calls again on it, so neither side loses
 * work, or stops and says so. Every caller that saves after a tool call goes through here.
 * @param {BuilderDraft} draftWrap
 * @param {Parameters<typeof persistDraftOnce>[1]} [opts]
 */
function persistDraft(draftWrap, opts = {}) {
    return persistDraftOnce(draftWrap, { ...opts, rebase: opts.rebase || turnRebase(draftWrap) });
}

module.exports = {
    TOOL_SCHEMAS,
    MUTATING_TOOLS,
    DATA_MODEL_TOOLS,
    dataToolRebase,
    savesDraftAfter,
    applyToolCall,
    persistDraft,
    persistDataModel,
    // exposed for tests + the route (plan bounding is reused route-side)
    boundPlanArtifact,
    _test: {
        resolveParent, buildComponentNode, automationSummaryRow, newId, normalizeLogicValue,
        normalizeComputed, normalizeValidations, normalizeNodeField,
        NODE_LOGIC_FIELDS, NODE_AUTHORABLE_FIELDS, COMPONENT_ENTRY_KEYS,
        readBatchArg, runPatchBatch,
        mergeTableOp, findTableRefs, rowCountsById,
        boundPlanArtifact, isFreshDraft, PLAN_LIMITS, MAX_QUERY_LIMIT,
        MAX_SCREENSHOTS_PER_TURN,
    },
};

/**
 * @typedef {{ id: string, type?: string, name?: string, props?: Record<string, unknown>, style?: Record<string, unknown>, visible?: boolean, children?: AppNode[], [k: string]: unknown }} AppNode
 * @typedef {{ id: string, name?: string, style?: Record<string, unknown>, children?: AppNode[], [k: string]: unknown }} AppSection
 * @typedef {{ id: string, name?: string, icon?: string, showInNav?: boolean, maxWidth?: string, sections?: AppSection[], [k: string]: unknown }} AppScreen
 * @typedef {{ schemaVersion?: number, meta?: { name?: string, description?: string, icon?: string }, theme?: Record<string, string>, homeScreenId?: string|null, roles?: Array<{ id: string, name: string }>, screens?: AppScreen[], actions?: Record<string, ToolArgs>, nav?: { style?: string, groups?: Array<{ id: string, label?: string, icon?: string, screens?: string[] }> }, variables?: Array<{ name: string, type?: string, default?: unknown }>, [k: string]: unknown }} AppDef
 */

/**
 * The draft wrapper the route hangs on a turn (see the header). Every builder
 * tool takes it as `draftWrap`.
 * @typedef {{
 *   userId: string, orgId?: string|null, appId?: string|null, version?: number|null, builderSessionId?: string|null,
 *   def: AppDef, finalized?: boolean, dataModel?: import('./builderTools/dataTools').DataModel|null,
 *   dataModelVersion?: number, rowCounts?: Record<string, number|string>,
 *   datasetIds?: Array<{ id: string, name?: string, params?: string[] }>,
 *   linkedTables?: Awaited<ReturnType<typeof import('./linkedTables').describeLinkedTables>>,
 *   modelSupportsVision?: boolean, _screenshotsThisTurn?: number, _turnMessage?: string,
 *   _screenConstraint?: ReturnType<typeof import('../core/llm/screenConstraints').deriveScreenConstraints>,
 *   _ownedAutomations?: Map<string, { isActive: boolean }>, _documents?: Array<{ id: string, name?: string }>|null,
 *   _ownerDatatables?: Awaited<ReturnType<typeof import('./datatableSource').listOwnerDatatableIds>>,
 *   _lastAddedScreenId?: string, _lastTouchedScreenId?: string, _syncedMetaKey?: string,
 *   _addedBatches?: Map<string, import('./builderTools/definitionTools/addComponents').BatchRecord>,
 *   _lastRejected?: { sig?: string, patch?: { ops?: Parameters<typeof import('../core/llm/suggestedPatch').applyPatchOps>[1] } }|null,
 *   buildRole?: 'owner'|'builder', actorId?: string, partSaves?: BuilderPartSaves,
 *   _heldForOwner?: Array<{ changeId: string, part: string, reasons: string[], reasonMsgs: unknown[] }>,
 * }} BuilderDraft
 *   `rowCounts`: keyed by TABLE ID; `_screenConstraint`: the person's screen-count rule for this turn.
 *   A turn a builder of the app runs (not its owner): `userId` is the owner (the stores read the
 *   owner's app, as the builder's hand routes do), `actorId` the builder, `buildRole` 'builder', and
 *   `partSaves` the writers that save part by part as that builder (builderTools/builderTurnRights.mts
 *   says which tools such a turn runs).
 */

/**
 * The writers of a builder's turn (usecases/ai/appStudioBuilder/builderSaves.mts), in the shape of
 * the owner's whole saves.
 * @typedef {{
 *   saveDefinition: (draft: BuilderDraft, def: unknown, expectedVersion: number|null) => Promise<{ ok?: boolean, version?: number, definition?: unknown, conflict?: boolean, currentVersion?: number, notFound?: boolean, refused?: { status: number, error: string, code?: string } }>,
 *   saveModel: (draft: BuilderDraft, model: unknown, expectedVersion: number|null, opts?: { onUnconvertible?: unknown }) => Promise<Record<string, any>>,
 * }} BuilderPartSaves
 */

/**
 * What a builder tool answers: `{ error, _fixHint }` for a rejected call,
 * otherwise tool-specific fields (plus `_hints`).
 * @typedef {Record<string, unknown> & { error?: string, _fixHint?: string, _hints?: string[] }} ToolResult
 */

/**
 * The arguments of one tool call: JSON the model wrote, shaped by that tool's
 * schema in builderTools/schemas.js and read defensively by each tool.
 * @typedef {Record<string, any>} ToolArgs
 */
