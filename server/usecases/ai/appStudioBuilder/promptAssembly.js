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
const { focusDraft, planForModel, systemForPlan } = require('./contextPlan.mts');
const { renderOwnerContextNote } = require('../../../appStudio/builderPrompt');
const { getProfileForModel, selectToolMenu } = require('../../../appStudio/builderModelProfiles');
const { TOOL_SCHEMAS } = require('../../../appStudio/builderTools');
const { codeComponentsForTurn, codeToolMenu, renderCodeComponentsNote } = require('../../../appStudio/code/builderMenu.mts');
const { measureToolMenu } = require('../../../appStudio/builderPrompt/measuresMenu.mts');
const { recipeToolsForTurn, recipeToolMenu } = require('../../../appStudio/warehouse/recipeMenu.mts');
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
 * Everything the build loop reads about "what the model is being asked":
 * { profile, sys, tools, toolNameSet, history, storedHistory, approvedPlanForTurn, composed,
 * messages }. Mutates the draftWrap with the keyed owner catalogs the tools
 * check against at write time.
 * @param {{
 *   send: import('../builderShared').BuilderSend,
 *   userId: string,
 *   modelId: string,
 *   resolvedTier: string,
 *   draftWrap: import('../../../appStudio/builderTools').BuilderDraft & { _documentDiscoveryRequired?: boolean },
 *   priorSnapshot?: { messages?: Array<{ role?: string, content?: unknown }>, pendingPlan?: { plan?: unknown }, approvedPlan?: unknown, reviewQuestions?: unknown, questionsMeta?: unknown, testReport?: unknown }|null,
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
 * }} opts
 */
async function assembleTurnPrompt({
    send, userId, modelId, resolvedTier, draftWrap, priorSnapshot, isApproval, planApproval, planMode, workMode, agentKind, assignedScreens,
    editorContext, inboundImages, modelSupportsVision, effectiveMessage, designNotes, confirmation = null, imageTools = [], personLanguage = null, proseParts,
}) {
    // Capability profile for this model — with the admin override map
    // `builder_model_profiles` ({ "<modelId>": {band, temperature, …} })
    // the automation builder already honours. Without it the configured
    // Gemma temperature was silently replaced by the band default.
    let profileOverrides = null;
    try {
        const raw = await configStore.getConfig('builder_model_profiles');
        profileOverrides = raw && typeof raw === 'object' ? raw
            : (typeof raw === 'string' && raw.trim() ? JSON.parse(raw) : null);
    } catch (_) { profileOverrides = null; }
    const profile = getProfileForModel(modelId, profileOverrides);
    const contextPlan = await planForModel({ modelId, orgId: draftWrap.orgId, agentKind });
    log.info(`[AppStudioBuilder] model=${modelId} tier=${resolvedTier} profile=${JSON.stringify(profile)}`);

    // The app's owner (draftWrap.userId): on a builder's turn the caller is the builder, and an
    // action may only run what the owner's app can run. The lists are the owner's, so a builder's
    // prompt does not show them (renderBuilderTurnNote says how to treat such a step).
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
    const automationRows = dataTurn ? [] : await loadOwnerAutomations(draftWrap.userId || userId, draftWrap);
    const documentRows = dataTurn ? [] : await loadOwnerDocuments(draftWrap.userId || userId, draftWrap);

    const sys = dataTurn ? dataTurn.sys : systemForPlan(contextPlan, toolset);
    const specialist = agentKind && agentKind !== 'coordinator';

    // The tool menu (turnToolMenu). The discuss mode is enforced by refusing calls (workMode.mts),
    // not by a smaller menu. Code components on: the note says so; off: it says how to tell the user.
    const codeState = dataTurn ? null : await codeComponentsForTurn(draftWrap);
    const tools = dataTurn ? dataTurn.tools : turnToolMenu({ profile, toolset, codeState: /** @type {NonNullable<typeof codeState>} */ (codeState), recipeOn, workMode, imageTools, builderTurn });
    const toolNameSet = new Set(tools.map((/** @type {{ function?: { name?: string }, name?: string }} */ t) => (t && t.function && t.function.name) || t.name).filter(Boolean));

    // Prior conversation from the persisted snapshot (server-owned — the
    // client does not resend history). Few-shot policy and the history
    // window are the compose site's (composeAppTurnMessages).
    const history = sanitizeHistory(priorSnapshot?.messages);
    // What the next save keeps: the same lines with their step rows (./turnLoop.js keptHistory).
    const storedHistory = keptHistory(priorSnapshot?.messages);

    // Live draft state (+ data block) and the other machine notes ride
    // INSIDE the single user message (never in the cached system prompt;
    // see the cache-discipline note at the top).
    // ── Wave 5: the approved plan travels as a machine message EVERY turn
    //    until the build finalizes. On an approval turn it comes from the
    //    (possibly-edited) artifact in the body; on later turns it is
    //    re-rendered from the persisted approvedPlan (fixes plan amnesia —
    //    the approval-turn injection alone is stripped from history next
    //    turn, so without re-rendering the model forgets the plan). ──

    const contextNote = renderEditorContextNote(editorContext, {
        recipeTools: recipeOn, editableDef: toolNameSet.has('app_code_component') ? draftWrap.def : null,
    });
    const approvedPlanNote = approvedPlanForTurn ? renderApprovedPlanNote(approvedPlanForTurn, { toolset }) : null;
    const planPolicyNote = renderPlanPolicyNote(planMode);

    // ── The human's attached image(s). Vision-capable models get them as
    //    image content blocks on the USER turn message (the same
    //    { type:'image_url' } shape app_screenshot uses on its way to the
    //    model, so one adapter code path serves both). A blind model gets
    //    a machine note instead, and the user is told plainly in the
    //    stream that the picture was ignored — never a silent drop. ──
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

    // The look of a new app (./designBrief.mts): a per-app seed and, once per build, a design
    // brief from its own model call. Per-turn text, so it rides here and never in `sys`.
    const designTurnNotes = designNotes && !dataTurn ? await designNotes({ profile, approvedPlan: approvedPlanForTurn }) : [];
    const confirmationNote = confirmation ? `${CONFIRMATION_PREFIX}\n${confirmation}` : null;

    const includeCode = !agentKind || agentKind === 'coordinator' || agentKind === 'code';
    const codeNote = codeState && includeCode
        ? renderCodeComponentsNote(codeState, builderTurn, contextPlan.compact || agentKind === 'coordinator') : null;
    const composed = composeAppTurnMessages({
        profile: dataTurn ? dataComposeProfile(profile) : specialist || contextPlan.compact ? { ...profile, fewShots: 0 } : profile, modelId, sys,
        history: priorSnapshot?.messages,
        notes: dataTurn
            // A data turn: what is in view, the language, the work mode, a held change; no screens, no plan, no owner catalogue.
            ? [dataTurn.focusNote, renderLanguageNote(personLanguage), dataTurn.workModeNote, confirmationNote, imageNote]
            : [focusDraft(renderDraftStateNote(draftWrap.def, draftWrap), contextPlan, editorContext, assignedScreens), ...designTurnNotes,
                builderTurn ? renderBuilderTurnNote() : specialist ? null : renderOwnerContextNote(automationRows, documentRows),
                codeNote, renderLanguageNote(personLanguage), approvedPlanNote, contextNote, planPolicyNote, workModeNote, confirmationNote, lastTestReport(priorSnapshot, toolNameSet.has('app_run_tests')), imageNote],
        userTurnContent,
    });
    const { messages } = composed;
    // Proof for the box: identical digests on two consecutive turns mean
    // the prefix cache holds; a moving `sys` names the culprit. `tools`
    // hashes the NAMES (menu identity), `toolBytes` the serialised schemas
    // — a description edit moves only the second. `fewShots` is a hash of
    // the bytes, like the automation builder's line, so two sessions can be
    // compared with grep.
    log.info(`[AppStudioBuilder] prefix sys=${systemPrefixFingerprint(sys)} tools=${toolSetFingerprint(tools)} toolBytes=${toolBytesFingerprint(tools)} fewShots=${systemPrefixFingerprint(JSON.stringify(composed.fewShotMessages))} n=${composed.fewShotMessages.length} history=${composed.windowedHistory.length}`);
    return { contextPlan, profile, sys, tools, toolNameSet, history, storedHistory, approvedPlanForTurn, workModeState, composed, messages, dataView: dataTurn ? dataTurn.view : null };
}

module.exports = { assembleTurnPrompt };
