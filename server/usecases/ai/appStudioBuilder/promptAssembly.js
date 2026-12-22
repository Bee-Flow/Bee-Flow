// @typecheck strict
/**
 * App Studio Builder — the prompt for one turn.
 *
 * The capability profile for the chosen model, the owner's catalog (automations +
 * designed documents, which the core tool menu has no list tools for), the
 * system prompt, the tool menu, and the folded user message the round is
 * actually sent.
 *
 * PROMPT-CACHE DISCIPLINE: the system prompt is byte-stable across turns —
 * every per-turn fact (draft state, approved plan, editor context, the blind-
 * image note) rides INSIDE the single user message instead, so a provider
 * prefix cache keeps hitting while the user iterates. The one log line prints
 * the prefix digests so two consecutive turns can be compared with grep.
 */

const configStore = require('../../../stores/configStore');
const { boundPlanArtifact } = require('../../../appStudio/builderTools');
const { codeBuildPlan, focusDraft, planForModel, systemForPlan, testRepairPlan } = require('./contextPlan.mts');
const { OWNER_CONTEXT_PREFIX, renderOwnerContextNote } = require('../../../appStudio/builderPrompt');
const { getProfileForModel, selectToolMenu } = require('../../../appStudio/builderModelProfiles');
const { TOOL_SCHEMAS } = require('../../../appStudio/builderTools');
const { codeComponentsForTurn, codeToolMenu, renderCodeComponentsNote, teamCodeNote } = require('../../../appStudio/code/builderMenu.mts');
const { measureToolMenu } = require('../../../appStudio/builderPrompt/measuresMenu.mts');
const { recipeToolsForTurn, recipeToolMenu } = require('../../../appStudio/warehouse/recipeMenu.mts');
const { previousBuildNote } = require('./buildRepair.mts');
const { renderLanguageNote } = require('./languageNote.mts');
const { systemPrefixFingerprint, toolSetFingerprint, toolBytesFingerprint } = require('../../../core/llm/promptCacheStability');
const { sanitizeHistory, keptHistory, CONFIRMATION_PREFIX, TEST_REPORT_PREFIX } = require('./turnLoop');
const { composeAppTurnMessages } = require('./turnMessages');
const { renderDraftStateNote, renderApprovedPlanNote, renderPlanPolicyNote, renderEditorContextNote, renderWorkModeNote } = require('./turnNotes');
const { ASK_QUESTIONS_TOOL, WORK_MODE_PLAN_TOOL_NAMES } = require('./workMode.mts');
const { isFreshDraft } = require('../../../appStudio/builderTools/templateTools');
const { renderBlindImageNote, renderUserImageFraming, renderVisionUnsupportedNotice } = require('./inboundImages');
const { sayTurnLine } = require('./turnLine.mts');
const { isBuilderTurn, builderTurnMenu, renderBuilderTurnNote } = require('../../../appStudio/builderTools/builderTurnRights.mts');
const { prepareDataTurn, dataComposeProfile } = require('./dataTurn.mts');
const log = require('../../../telemetry/log');
const { fallback } = require('../../../utils/bestEffort');

/**
 * The [TEST REPORT] of the last turn, for any menu with the test runner.
 * @param {{ testReport?: unknown }|null|undefined} priorSnapshot
 * @param {boolean} canRun
 * @returns {string|null}
 */
function lastTestReport(priorSnapshot, canRun) {
    const note = priorSnapshot?.testReport;
    if (!canRun || typeof note !== 'string' || !note.startsWith(TEST_REPORT_PREFIX)) return null;
    return note.slice(0, 4000);
}

/** @param {TurnPromptOptions} opts @param {boolean} canEdit */
function lastBuildFailure(opts, canEdit) {
    if (!canEdit || opts.agentKind) return null;
    return previousBuildNote(opts.priorSnapshot?.buildFailure, opts.draftWrap);
}

/**
 * The owner's automations for the OWNER CONTEXT note, and the keyed list app_set_action checks a run_automation
 * against (on draftWrap). Best-effort: a failure leaves the empty list.
 * @param {string} userId
 * @param {Record<string, any>} draftWrap
 * @returns {Promise<import('../../../appStudio/builderPrompt').AutomationRow[]>}
 */
async function loadOwnerAutomations(userId, draftWrap) {
    // Owner's automations — rendered into the OWNER CONTEXT machine note of
    // the folded user message (renderOwnerContextNote; out of the system
    // prompt since 2026-09-17 so the prefix is one text for every user).
    // Best-effort.
    /** @type {import('../../../appStudio/builderPrompt').AutomationRow[]} */
    let automationRows = [];
    try {
        const automationStore = require('../../../stores/automationStore');
        const rows = /** @type {Array<NonNullable<Awaited<ReturnType<typeof automationStore.getAutomationsForUser>>[number]>>} */ (await automationStore.getAutomationsForUser(userId)); // rows mapped one to one
        automationRows = (rows || []).slice(0, 100).map((a) => {
            const trigger = a?.definition?.trigger || {};
            const kind = trigger.kind || a.triggerType || 'manual';
            /** @type {import('../../../appStudio/builderPrompt').AutomationRow} */
            const row = {
                id: a.id,
                title: a.title,
                description: typeof a.description === 'string' ? a.description.slice(0, 140) : '',
                isActive: !!a.isActive,
                trigger: kind,
            };
            if (kind === 'agent_call') {
                const props = trigger.parametersSchema?.properties;
                row.params = props && typeof props === 'object' ? Object.keys(props) : [];
            }
            return row;
        });
        // The same list, keyed, for the tool-time check in app_set_action:
        // a run_automation naming an automation the owner does not have is
        // refused when it is written, not at finalize.
        draftWrap._ownedAutomations = new Map((rows || []).map((a) => [a.id, { isActive: !!a.isActive }]));
    } catch (err) { fallback('usecases/ai/appStudioBuilder/promptAssembly:assembleTurnPrompt', err); /* prompt renders the empty-state line */ }

    return automationRows;
}

/**
 * The owner's designed documents for the same note, and the keyed list fill_document checks against (on draftWrap).
 * @param {string} userId
 * @param {Record<string, any>} draftWrap
 */
async function loadOwnerDocuments(userId, draftWrap) {
    // Owner's designed documents — rendered into the same note, and for the
    // same reason: the core tool menu has no list tools, so a document a
    // small model cannot discover is one it invents an id for.
    /** @type {Awaited<ReturnType<typeof import('../../../automation/builderDocumentCatalog').buildDocumentCatalogForUser>>} */
    let documentRows = [];
    draftWrap._documentDiscoveryRequired = true;
    try {
        const { buildDocumentCatalogForUser } = require('../../../automation/builderDocumentCatalog');
        documentRows = await buildDocumentCatalogForUser(userId);
        // The keyed list for the tool-time check: a fill_document naming a
        // document the owner does not have is refused when it is written.
        draftWrap._documents = documentRows;
    } catch (err) { fallback('usecases/ai/appStudioBuilder/promptAssembly:assembleTurnPrompt#2', err); /* prompt renders the empty-state line; the gate stays permissive */ }

    return documentRows;
}

/**
 * The tool menu of the turn. It keys off the capability profile: small models get the reduced
 * core subset; every capable model gets the FULL menu, app_screenshot included. Code components
 * (appStudio/code/builderMenu.mts): on, every band gets the tools to write one; off, no band gets
 * them. Measures and the calendar (appStudio/builderPrompt/measuresMenu.mts): every band gets
 * their tools. The recipe tools of model tables (appStudio/warehouse/recipeMenu.mts): only while the
 * assistant in the query editor (and so the warehouse) is on. With a work mode the question card's tool joins the menu, in EVERY mode, so
 * switching mode between turns keeps the cached tools array, and so do the plan tools on the
 * small-band menu (the work-mode notes name them). A builder's turn is offered only the tools a
 * builder may run (builderTurnRights.mts).
 * @param {{ profile: ReturnType<typeof getProfileForModel>, toolset: 'core'|'full', codeState: Awaited<ReturnType<typeof codeComponentsForTurn>>, recipeOn: boolean, workMode?: string|null, imageTools: Array<{ type: string, function: { name: string, description: string, parameters: object } }>, builderTurn: boolean }} menu
 */
function turnToolMenu({ profile, toolset, codeState, recipeOn, workMode, imageTools, builderTurn }) {
    const baseTools = recipeToolMenu(codeToolMenu(measureToolMenu(selectToolMenu(profile, TOOL_SCHEMAS), TOOL_SCHEMAS, toolset), TOOL_SCHEMAS, codeState, toolset), recipeOn);
    const planTools = workMode && toolset === 'core'
        ? TOOL_SCHEMAS.filter((/** @type {{ function: { name: string } }} */ t) => WORK_MODE_PLAN_TOOL_NAMES.has(t.function.name))
        : [];
    const fullMenu = [...baseTools, ...planTools, ...imageTools, ...(workMode ? [ASK_QUESTIONS_TOOL] : [])];
    return builderTurn ? builderTurnMenu(fullMenu) : fullMenu;
}

/**
 * The approved plan of the turn. On an approval turn it comes from the (possibly-edited) artifact
 * in the body; on later turns from the persisted approvedPlan.
 * @param {boolean|undefined} isApproval
 * @param {{ plan?: unknown }|undefined} planApproval
 * @param {{ pendingPlan?: { plan?: unknown }, approvedPlan?: unknown }|null|undefined} priorSnapshot
 */
function approvedPlanOf(isApproval, planApproval, priorSnapshot) {
    // A replacement awaiting a decision supersedes consent in older saved sessions too.
    if (!isApproval) return priorSnapshot?.pendingPlan ? null : priorSnapshot?.approvedPlan || null;
    const bounded = boundPlanArtifact(/** @type {import('../../../appStudio/builderTools').ToolArgs} */ (/** @type {NonNullable<typeof planApproval>} */ (planApproval).plan || {})); // an approval turn carries one
    return (!bounded.error && bounded.plan)
        || priorSnapshot?.pendingPlan?.plan
        || priorSnapshot?.approvedPlan
        || null;
}

/**
 * @typedef {{
 *   send: import('../builderShared').BuilderSend,
 *   userId: string,
 *   modelId: string,
 *   resolvedTier: string,
 *   draftWrap: import('../../../appStudio/builderTools').BuilderDraft & { _documentDiscoveryRequired?: boolean },
 *   priorSnapshot?: { messages?: Array<{ role?: string, content?: unknown }>, pendingPlan?: { plan?: unknown }, approvedPlan?: unknown, reviewQuestions?: unknown, questionsMeta?: unknown, testReport?: unknown, buildFailure?: unknown }|null,
 *   isApproval?: boolean,
 *   planApproval?: { planId?: string, action: 'approve', plan?: unknown },
 *   planMode?: string,
 *   workMode?: import('./workMode.mts').WorkMode,
 *   editorContext?: import('./turnNotes').EditorContext|null,
 *   inboundImages: Array<{ dataUrl: string, mimeType: string, bytes: number }>,
 *   modelSupportsVision?: boolean,
 *   effectiveMessage: string,
 *   designNotes?: (ctx: { profile: ReturnType<typeof getProfileForModel>, approvedPlan: unknown }) => Promise<string[]>,
 *   confirmation?: string|null,
 *   imageTools?: Array<{ type: string, function: { name: string, description: string, parameters: object } }>,
 *   personLanguage?: string|null,
 *   proseParts?: string[],
 *   agentKind?: import('./team/teamPlan.mts').AgentKind,
 *   assignedScreens?: string[],
 * }} TurnPromptOptions
 */

/** @typedef {ReturnType<typeof getProfileForModel>} ModelProfile */
/** @typedef {import('./contextPlan.mts').ContextPlan} ContextPlan */

/** Apply the installation's per-model overrides, including its temperature.
 * @param {string} modelId */
async function turnProfile(modelId) {
    let profileOverrides = null;
    try {
        const raw = await configStore.getConfig('builder_model_profiles');
        profileOverrides = raw && typeof raw === 'object' ? raw
            : (typeof raw === 'string' && raw.trim() ? JSON.parse(raw) : null);
    } catch (_) { profileOverrides = null; }
    return getProfileForModel(modelId, profileOverrides);
}

/**
 * Resolve the server's view of consent, permissions and the active data area
 * before choosing either the tool menu or any text that describes it.
 * @param {TurnPromptOptions} opts
 * @param {ModelProfile} profile
 */
async function turnPolicy(opts, profile) {
    const { draftWrap, isApproval, planApproval, priorSnapshot, workMode, editorContext, effectiveMessage } = opts;
    const builderTurn = isBuilderTurn(draftWrap);
    const recipeOn = await recipeToolsForTurn(draftWrap);
    /** @type {'core'|'full'} */
    const toolset = profile.toolset === 'core' ? 'core' : 'full';
    // The approved plan of the turn (see the note at its use below).
    const approvedPlanForTurn = approvedPlanOf(isApproval, planApproval, priorSnapshot);
    // The work mode's state for this turn. `closed`: this plan already had its
    // question round (the snapshot's questionsMeta, cleared by a proposed plan,
    // an approval or a finalize).
    const workModeState = workMode
        ? { mode: workMode, approved: !!approvedPlanForTurn, fresh: isFreshDraft(draftWrap), closed: !!priorSnapshot?.questionsMeta, toolset }
        : null;
    const workModeNote = renderWorkModeNote(workModeState, { priorQuestions: priorSnapshot?.reviewQuestions, message: effectiveMessage });
    // In the Data area: a small tool pack, the data rules and the digest of the model (./dataTurn.mts).
    const dataTurn = await prepareDataTurn({ editorContext, draftWrap, message: effectiveMessage, recipeOn, builderTurn, workMode, discussNote: workModeNote });
    return { builderTurn, recipeOn, toolset, approvedPlanForTurn, workModeState, workModeNote, dataTurn };
}

/** @param {ContextPlan} plan */
function isSpecialist(plan) {
    return !!plan.agentKind && plan.agentKind !== 'coordinator';
}

/** @param {ContextPlan} plan @param {readonly { function: { name: string } }[]} tools */
function ownerDiscovery(plan, tools) {
    if (!plan.codeBuild && !plan.testRepair && plan.agentKind !== 'coordinator') return null;
    const available = new Set(tools.map(t => t.function.name));
    if (!['app_list_automations', 'app_search_documents', 'app_read_document', 'app_inspect_catalog'].every(name => available.has(name))) return null;
    return OWNER_CONTEXT_PREFIX + '\nOnly when needed, use app_list_automations or app_search_documents via the tool guide. '
        + 'Use exact owner ids. Read the selected document with app_read_document before filling it and pin its versionId. Never invent ids.';
}

/**
 * Load the owner's catalog for write-time validation even when it must
 * stay out of a collaborator's or specialist's prompt. Data turns have a
 * dedicated tool pack and need no owner catalog at all.
 * @param {TurnPromptOptions} opts
 * @param {Awaited<ReturnType<typeof turnPolicy>>} policy
 * @param {ModelProfile} profile
 * @param {ContextPlan} plan
 */
async function promptResources(opts, policy, profile, plan) {
    const { builderTurn, recipeOn, toolset, dataTurn } = policy;
    if (dataTurn) return { contextPlan: plan, sys: dataTurn.sys, tools: dataTurn.tools, ownerNote: null, codeNote: null };
    const { userId, draftWrap, workMode, imageTools = [], agentKind } = opts;
    const ownerId = draftWrap.userId || userId;
    const automationRows = await loadOwnerAutomations(ownerId, draftWrap);
    const documentRows = await loadOwnerDocuments(ownerId, draftWrap);
    const codeState = await codeComponentsForTurn(draftWrap);
    const tools = turnToolMenu({ profile, toolset, codeState, recipeOn, workMode, imageTools, builderTurn });
    const base = codeBuildPlan(plan, opts, codeState.on && !builderTurn);
    const contextPlan = !builderTurn && tools.some(t => t.function.name === 'app_run_tests') ? testRepairPlan(base, opts) : base;
    const ownerNote = builderTurn ? renderBuilderTurnNote()
        : isSpecialist(plan) ? null : ownerDiscovery(contextPlan, tools) ?? renderOwnerContextNote(automationRows, documentRows);
    const codeNote = agentKind && !builderTurn ? teamCodeNote(codeState, agentKind)
        : isSpecialist(plan) ? null : renderCodeComponentsNote(codeState, builderTurn, plan.compact);
    return { contextPlan, sys: systemForPlan(contextPlan, toolset), tools, ownerNote, codeNote };
}

/**
 * Keep attachments on the current user message. A model without vision
 * gets a note, and the person sees what the assistant could not read.
 * @param {TurnPromptOptions} opts
 */
async function userInput(opts) {
    const { modelId, send, inboundImages, modelSupportsVision, personLanguage = null, proseParts, effectiveMessage } = opts;
    const blindToImages = inboundImages.length > 0 && !modelSupportsVision;
    if (blindToImages) {
        // In the person's language and kept in the saved reply (./turnLine.mts); the reply starts below it.
        const notice = `${await sayTurnLine(personLanguage, renderVisionUnsupportedNotice(inboundImages.length, modelId))}\n\n`;
        send('message', { content: notice });
        proseParts?.push(notice);
    }
    const imageNote = blindToImages ? renderBlindImageNote(inboundImages.length) : null;
    const userTurnContent = (inboundImages.length && modelSupportsVision)
        ? [
            { type: 'text', text: String(effectiveMessage) },
            ...inboundImages.map((img) => ({ type: 'image_url', image_url: { url: img.dataUrl } })),
            { type: 'text', text: renderUserImageFraming(inboundImages.length) },
        ]
        : String(effectiveMessage);
    return { userTurnContent, imageNote };
}

/**
 * @param {ModelProfile} profile
 * @param {ContextPlan} plan
 * @param {import('./dataTurn.mts').DataTurn | null} dataTurn
 */
function messageProfile(profile, plan, dataTurn) {
    if (dataTurn) return dataComposeProfile(profile);
    return plan.agentKind || plan.compact || plan.codeBuild || plan.testRepair ? { ...profile, fewShots: 0 } : profile;
}

/**
 * Build a stable system prefix and fold the current app, selection and
 * approvals into the user message. The model's history is independent of
 * what the person can later reopen in the saved conversation.
 * @param {TurnPromptOptions} opts
 */
async function assembleTurnPrompt(opts) {
    const { modelId, resolvedTier, draftWrap, priorSnapshot, planMode, agentKind, assignedScreens,
        editorContext, designNotes, confirmation = null, personLanguage = null } = opts;
    const profile = await turnProfile(modelId);
    const basePlan = await planForModel({ modelId, orgId: draftWrap.orgId, agentKind });
    log.info(`[AppStudioBuilder] model=${modelId} tier=${resolvedTier} profile=${JSON.stringify(profile)}`);
    const policy = await turnPolicy(opts, profile);
    const { recipeOn, toolset, approvedPlanForTurn, workModeState, workModeNote, dataTurn } = policy;
    const { contextPlan, sys, tools, ownerNote, codeNote } = await promptResources(opts, policy, profile, basePlan);
    const toolNameSet = new Set(tools.map((/** @type {{ function?: { name?: string }, name?: string }} */ t) => t.function?.name || t.name).filter(Boolean));
    const history = sanitizeHistory(priorSnapshot?.messages);
    const storedHistory = keptHistory(priorSnapshot?.messages);
    const contextNote = renderEditorContextNote(editorContext, {
        recipeTools: recipeOn, editableDef: toolNameSet.has('app_code_component') ? draftWrap.def : null,
    });
    // The approved plan travels with every request until finalisation.
    const approvedPlanNote = approvedPlanForTurn ? renderApprovedPlanNote(approvedPlanForTurn, { toolset }) : null;
    const planPolicyNote = renderPlanPolicyNote(planMode);
    const { userTurnContent, imageNote } = await userInput(opts);

    // The look of a new app (./designBrief.mts): a per-app seed and, once per build, a design
    // brief from its own model call. Per-turn text, so it rides here and never in `sys`.
    const designTurnNotes = designNotes && !dataTurn ? await designNotes({ profile, approvedPlan: approvedPlanForTurn }) : [];
    const confirmationNote = confirmation ? `${CONFIRMATION_PREFIX}\n${confirmation}` : null;

    const composed = composeAppTurnMessages({
        profile: messageProfile(profile, contextPlan, dataTurn), modelId, sys,
        history: priorSnapshot?.messages,
        notes: dataTurn
            // A data turn: what is in view, the language, the work mode, a held change; no screens, no plan, no owner catalogue.
            ? [dataTurn.focusNote, renderLanguageNote(personLanguage), dataTurn.workModeNote, confirmationNote, imageNote]
            : [focusDraft(renderDraftStateNote(draftWrap.def, draftWrap), contextPlan, editorContext, assignedScreens), ...designTurnNotes,
                ownerNote,
                codeNote, renderLanguageNote(personLanguage), approvedPlanNote, contextNote, planPolicyNote, workModeNote, confirmationNote,
                lastTestReport(priorSnapshot, toolNameSet.has('app_run_tests')),
                lastBuildFailure(opts, toolNameSet.has('app_code_edit')), imageNote],
        userTurnContent,
    });
    const { messages } = composed;
    // Matching digests show prefix stability. Only the provider can report cache reads.
    log.info(`[AppStudioBuilder] prefix sys=${systemPrefixFingerprint(sys)} tools=${toolSetFingerprint(tools)} toolBytes=${toolBytesFingerprint(tools)} fewShots=${systemPrefixFingerprint(JSON.stringify(composed.fewShotMessages))} n=${composed.fewShotMessages.length} history=${composed.windowedHistory.length}`);
    return { contextPlan, profile, sys, tools, toolNameSet, history, storedHistory, approvedPlanForTurn, workModeState, composed, messages, dataView: dataTurn ? dataTurn.view : null };
}

module.exports = { assembleTurnPrompt };
