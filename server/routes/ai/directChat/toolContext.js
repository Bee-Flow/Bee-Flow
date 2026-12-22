// @typecheck strict
/**
 * Direct Chat — the context ./toolExec runs a tool call with.
 *
 * The getters and setters are toolExec's contract, not a convenience: they
 * point at the TurnState so a tool sees the live turn (the model id is
 * reassigned mid-call by the Flow stage swap). getTierToolParams memoizes the
 * per-tool-call config read for the rest of the request. Moved verbatim out
 * of streamTurn.js.
 */

const configStore = require('../../../stores/configStore');
const { makeTierToolParamsGetter } = require('../../../usecases/ai/directChat/toolExec');
const { handleSessionSkillCompleteResult } = require('../../../usecases/ai/directChat/stepMachine');
const { keepPageRows } = require('../../../core/documents/pagePictures/trustRow.mts');
const { webResultsReceiver } = require('../../../core/webSearch/searchCard.mts');

/** @param {ReturnType<typeof import('./turnState').createTurnState>} turn */
async function resolveToolPrivacy(turn) {
    const { resolveCurrentTurnShield } = require('./inputShield');
    const { resolveRegexConfig } = require('../../../usecases/ai/directChat/inputRegexGate');
    const { orgShield, shieldSource } = await resolveCurrentTurnShield(turn.req, turn.userOrgId, turn.userId);
    return {
        orgShield,
        regexConfig: await resolveRegexConfig(orgShield, shieldSource),
        webSearchGuardEnabled: !!orgShield?.webSearchGuardEnabled,
        webSearchGuardPiiCategories: orgShield?.webSearchGuardPiiCategories || [],
    };
}

/** @param {ReturnType<typeof import('./turnState').createTurnState>} turn */
function createToolContextFactory(turn) {
    const getTierToolParams = makeTierToolParamsGetter(configStore);
    // What this turn adds to the conversation's files for office_inspect / office_edit: its own uploads
    // (kept once the attachments are read) and the versions it stores (core/documents/officeFileVersions.mts).
    const officeFiles = require('../../../core/documents/officeFileVersions.mts').createOfficeTurnFiles(() => turn.persistedAttachments);
    // The selection an edit must change (integrations/officeEditGuards.mts), and whether pages can be looked at.
    officeFiles.selection = () => turn.fileSelectionRow ?? null;
    officeFiles.pagesViewable = () => (turn.directChatTools || []).some((t) => t?.function?.name === 'view_file_pages');
    officeFiles.message = () => (typeof turn.message === 'string' ? turn.message : '');
    officeFiles.retryHeadKey = (documentId, sourceKey) => {
        const current = turn.libraryCurrent?.get(documentId);
        return current?.storageKey === sourceKey ? current.retryHeadKey : undefined;
    };
    officeFiles.isBlankKey = (documentId, sourceKey) => {
        const current = turn.libraryCurrent?.get(documentId);
        return current?.blank === true && current.storageKey === sourceKey;
    };
    // PDFs made per document this turn (document_download pdf, DOCUMENT_REVIEW_MAX_RENDERS).
    const documentRenders = new Map();
    // The surfaces of the conversation (core/conversation/a2uiTool.mts): folded from the history rows on first use.
    /** @type {import('../../../core/conversation/a2uiVisual.mts').VisualTurn} */
    const a2ui = require('../../../core/conversation/a2uiTool.mts').createA2uiTurn(turn.a2uiUi === true, () => turn.resolvedHistory, turn.a2uiHeld);
    // Rich visuals (show_visual, MCP Apps Views) as the tool stack offered them this turn (core/conversation/a2uiVisual.mts).
    Object.defineProperty(a2ui, 'richVisuals', { get: () => turn.richVisuals === true, enumerable: true });
    /** @param {{ userAuth: Awaited<ReturnType<typeof import('../../../utils/routeHelpers').getUserAuth>>, streamed: boolean }} opts */
    return ({ userAuth, streamed }) => ({
        streamed, userAuth,
        convId: turn.convId, resolvedTier: turn.resolvedTier, userOrgId: turn.userOrgId, userId: turn.userId,
        n8nOrgId: turn.n8nOrgId, req: turn.req,
        // The project this turn validated (./promptContext.js): read_project_meeting reads its meeting notes only.
        projectId: typeof turn.validProjectId === 'string' && turn.validProjectId ? turn.validProjectId : null,
        regexConfig: turn.regexConfig, webSearchGuardPiiCategories: turn.webSearchGuardPiiCategories,
        webSearchGuardEnabled: turn.webSearchGuardEnabled,
        // The first browse_web call of a turn starts no browser (usecases/ai/directChat/browseAskTwice.mts).
        browseAsk: turn.browseAsk, userMessage: () => turn.message,
        // The resolved shield, for its tool block lists (core/privacy/toolPiiGate.js).
        orgShield: turn.orgShield, resolveToolPrivacy: () => resolveToolPrivacy(turn),
        nanoBananaSettings: turn.nanoBananaSettings,
        // Incognito: a generated image is shown once and never stored (core/tools/imageGenTool.js).
        incognito: turn.incognito === true,
        attachments: turn.attachments, timezone: turn.timezone,
        // The earlier files of this conversation (read_file / view_image); view_image's
        // picture goes on this turn's own messages, never on a stored row.
        chatFiles: turn.chatFiles,
        // The conversation as this turn holds it: the history it read (opened with the session key where needed)
        // and this message with its uploads, which reach the stored row only when the turn ends. list_images gives
        // the pictures in it a ref (core/tools/imageGenTool.js).
        conversationRows: () => [
            ...(Array.isArray(turn.resolvedHistory) ? turn.resolvedHistory : []),
            { role: 'user', attachments: Array.isArray(turn.persistedAttachments) ? turn.persistedAttachments : [] },
        ],
        officeFiles, documentRenders, a2ui,
        onViewImage: turn.adapter?.supportsVision?.(turn.modelId) ? /** @param {import('../../../core/documents/chatFiles.mts').ImagePart} part @param {string} name */ (part, name) => {
            require('../../../core/documents/chatFilesPrompt.mts').addImageToLatestUserMessage(turn.messages, part, name);
        } : null,
        sessionSkills: turn.sessionSkills, webpageBuilderReadSlots: turn.webpageBuilderReadSlots,
        collectedToolHistory: turn.collectedToolHistory,
        // The documents the chat model may touch this turn (core/documents/aiDocumentScope.js).
        documentScope: turn.documentScope,
        notebookWriteGate: turn.notebookWriteGate,
        getModelId: () => turn.modelId,
        // The names on the live tool list sent to the model (load_tools and
        // skills extend it mid-turn): only these are dispatched.
        getOfferedToolNames: () => new Set(/** @type {Array<{ name?: string, function?: { name?: string } }>} */ (turn.directChatTools || [])
            .map((t) => t?.function?.name || t?.name).filter(Boolean)),
        getActivatedSessionSkillIds: () => turn.activatedSessionSkillIds,
        setActivatedSessionSkillIds: /** @param {string[]} ids */ (ids) => { turn.activatedSessionSkillIds = ids; },
        getCompletedSessionSkillIds: () => turn.completedSessionSkillIds,
        getRoundsInCurrentStep: () => turn.roundsInCurrentStep,
        setRoundsInCurrentStep: /** @param {number} n */ (n) => { turn.roundsInCurrentStep = n; },
        markWebpagePlanProposed: () => { turn.webpagePlanProposedThisTurn = true; },
        onImageGenerated: /** @param {{ data: string, mimeType: string | null, url?: string, filename?: string }} data */ (data) => turn.generatedImages.push(data),
        // A web search's results card (core/webSearch/searchCard.mts), and its update with late pictures: kept with the answer and shown live.
        onWebResults: webResultsReceiver(turn.webSearches, (search) => turn.send('web_results', { search })),
        // Page pictures' trust rows (view_file_pages) are also kept with the stored answer.
        send: /** @type {typeof turn.send} */ ((event, data) => { keepPageRows(turn, event, data); return turn.send(event, data); }),
        applyLoadTools: turn.applyLoadTools,
        swapModelForActiveStage: turn.swapModelForActiveStage,
        handleSessionSkillCompleteResult: /** @param {Parameters<typeof handleSessionSkillCompleteResult>[1]} toolArgs @param {Parameters<typeof handleSessionSkillCompleteResult>[2]} toolResult */ (toolArgs, toolResult) => handleSessionSkillCompleteResult(turn, toolArgs, toolResult),
        getTierToolParams,
        onSkillsActivated: turn.onSkillsActivated,
    });
}

module.exports = { createToolContextFactory };
