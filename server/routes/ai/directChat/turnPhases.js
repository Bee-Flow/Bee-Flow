// @typecheck
/**
 * Direct Chat — the setup phases of a streamed turn, in pipeline order, up to
 * the input gates: tool stack, prompt + history, document scope, the
 * shared-thread claim, session skills, the stage model swap, attachment
 * intake and the memory token swap. Split out of streamTurn.js; behaviour
 * unchanged. Every phase writes its result onto the shared TurnState.
 *
 * Returns false when a phase already ended the stream (the shared thread is
 * busy, or the Privacy Shield blocked an attachment): the turn must stop.
 */

const log = require('../../../telemetry/log');
const { assembleToolStack } = require('./toolStackAssembly');
const { buildPromptAndHistory, applyMemorySwap } = require('./promptAssembly');
const { setupSessionSkills } = require('./sessionSkillSetup');
const { claimSharedThreadTurn } = require('./sharedThreadLock');
const { swapModelForActiveStage } = require('../../../usecases/ai/directChat/stageModelSwap');
const { processAttachmentsAndUserMessage } = require('./attachmentIntake');
const { withholdIncognitoTools, incognitoPromptNote } = require('../../../core/conversation/incognito.mts');
const { createConversationLoader } = require('../../../usecases/ai/directChat/conversationLoad.mts');
const { encryptionOpts } = require('./shared');

/**
 * What the earlier files of this conversation are worth to this answer, for
 * the chat's source bar and "Based on" line (core/documents/chatSources.mts).
 * @param {{ resolvedHistory: unknown, chatSources: import('../../../core/documents/chatSources.mts').ChatSource[], send: (event: string, data: unknown) => void }} turn
 * @param {string} userId
 */
function announceChatSources(turn, userId) {
    const { describeChatSources } = require('../../../core/documents/chatSources.mts');
    turn.chatSources = describeChatSources(turn.resolvedHistory, userId);
    if (turn.chatSources.length > 0) turn.send('chat_sources', { files: turn.chatSources });
}

/**
 * Does this turn read earlier files on demand? Only when the model can call
 * tools; one that cannot keeps the full replay (core/agentRuntime/historyHydrator.js).
 * @param {{ directChatTools?: unknown, config?: { providerType?: string } | null, modelId?: string }} turn
 */
function filesOnDemandFor(turn) {
    const { modelTakesTools } = require('../../../core/documents/chatFilesPrompt.mts');
    return Array.isArray(turn.directChatTools) && modelTakesTools(turn.config?.providerType, turn.modelId);
}

/**
 * Whether this conversation holds a Word, Excel or PowerPoint file or a PDF office_inspect / office_edit
 * can open: an earlier one whose original was kept, or one attached to this very message
 * (integrations/officeFileTools.mts), or a picture opened from Documents (its edits are its next version
 * there). A picture uploaded to the chat alone does not offer them: crop_image works on it.
 * @param {{ chatFiles: import('../../../core/documents/chatFiles.mts').ChatFile[], attachments?: Array<{ name?: unknown, type?: unknown }> | null }} turn
 * @param {string} userId
 */
function hasOfficeFile(turn, userId) {
    const { officeFilesOf, isOfficeCandidateName } = require('../../../core/documents/officeFileRef.mts');
    if (officeFilesOf(turn.chatFiles, userId).some((f) => f.kind !== 'image') || hasLibraryPicture(turn, userId)) return true;
    return (Array.isArray(turn.attachments) ? turn.attachments : []).some((a) => !!a && isOfficeCandidateName(a.name, a.type));
}

/**
 * Whether the conversation holds a picture of the Documents library.
 * @param {{ chatFiles: import('../../../core/documents/chatFiles.mts').ChatFile[] }} turn
 * @param {string} userId
 */
function hasLibraryPicture(turn, userId) {
    const { officeFilesOf } = require('../../../core/documents/officeFileRef.mts');
    const { isLibraryFileKey } = require('../../../core/documents/libraryFileSource.mts');
    return officeFilesOf(turn.chatFiles, userId).some((f) => f.kind === 'image' && isLibraryFileKey(f.storageKey));
}

/**
 * The office formats this conversation holds (its kept files and this message's attachments), for
 * the per-format office tool descriptions (integrations/officeFileToolDefs.mts).
 * @param {{ chatFiles: import('../../../core/documents/chatFiles.mts').ChatFile[], attachments?: Array<{ name?: unknown, type?: unknown }> | null }} turn
 * @param {string} userId
 */
function officeFormats(turn, userId) {
    const { officeFilesOf } = require('../../../core/documents/officeFileRef.mts');
    const kept = officeFilesOf(turn.chatFiles, userId).filter((f) => f.kind !== 'image').flatMap((f) => [f.format, f.name]);
    const attached = (Array.isArray(turn.attachments) ? turn.attachments : []).map((a) => (a && typeof a.name === 'string' ? a.name : ''));
    return [...kept, ...attached].filter((x) => typeof x === 'string' && x);
}

/**
 * The earlier files of this conversation, the tools that read them back and
 * the list of them in the volatile system block (core/documents/chatFiles.mts,
 * chatFilesPrompt.mts). Only on demand, and only when there is a file. A file
 * from Documents is there at its current version (`turn.libraryCurrent`,
 * core/documents/libraryChatFiles.mts). The document a PDF among them was built from joins the turn's
 * document scope.
 * @param {{ resolvedHistory: unknown, documentScope?: { add?(id: unknown): void } | null, libraryCurrent?: ReadonlyMap<string, import('../../../core/documents/libraryChatFiles.mts').LibraryCurrent> | null, directChatTools: Array<{ function?: { name?: string } }>, chatFiles: import('../../../core/documents/chatFiles.mts').ChatFile[], filesOnDemand?: boolean, incognito?: boolean, volatileMessage?: { content?: unknown } | null, adapter?: { supportsVision?: (modelId: string) => boolean } | null, modelId?: string, attachments?: Array<{ name?: unknown, type?: unknown }> | null }} turn
 * @param {string} userId
 */
function offerChatFiles(turn, userId) {
    const { collectChatFiles, viewImageTool, chatFileTools } = require('../../../core/documents/chatFiles.mts');
    const { filesManifest } = require('../../../core/documents/chatFilesPrompt.mts');
    const { withCurrentLibraryVersions } = require('../../../core/documents/libraryChatFiles.mts');
    turn.chatFiles = withCurrentLibraryVersions(collectChatFiles(turn.resolvedHistory, userId), turn.libraryCurrent, userId);
    // A PDF of the chat that is a render of a document: that document is shared with the turn (rule (d) of the scope).
    require('../../../core/documents/aiDocumentScope').shareSourceDocuments(turn.documentScope, turn.chatFiles);
    if (!turn.filesOnDemand || !Array.isArray(turn.directChatTools)) return;
    const vision = !!(turn.adapter?.supportsVision && turn.modelId && turn.adapter.supportsVision(turn.modelId));
    const offered = new Set(turn.directChatTools.map(t => t?.function?.name));
    const tools = chatFileTools(turn.chatFiles);
    if (vision) tools.push(viewImageTool());
    if (hasOfficeFile(turn, userId)) {
        tools.push(...require('../../../integrations/officeFileToolDefs.mts').officeToolDefinitions(officeFormats(turn, userId), hasLibraryPicture(turn, userId)));
        tools.push(require('../../../integrations/showFileTool.mts').showFileTool(), require('../../../integrations/undoFileChangeTool.mts').undoFileChangeTool());
    }
    tools.push(...require('../../../core/tools/viewFilePagesTool.mts').filePictureTools(turn.chatFiles, userId, { vision, attachments: turn.attachments }));
    // Incognito: none of the tools that store a file (core/conversation/incognito.mts).
    for (const tool of withholdIncognitoTools(tools, turn.incognito === true)) {
        if (!offered.has(tool.function.name)) turn.directChatTools.push(tool);
    }
    const images = require('../../../core/media/imageHistory.mts').madeImages(turn.resolvedHistory);
    const manifest = filesManifest(turn.chatFiles, { vision, images, attached: turn.attachments, listImages: offered.has('list_images') });
    if (manifest && turn.volatileMessage && typeof turn.volatileMessage.content === 'string') turn.volatileMessage.content += manifest + blankFileNote(turn.libraryCurrent);
}

/** @param {ReadonlyMap<string, import('../../../core/documents/libraryChatFiles.mts').LibraryCurrent> | null | undefined} library */
function blankFileNote(library) {
    const blank = [...(library?.values() ?? [])].filter((file) => file.blank);
    if (blank.length !== 1) return '';
    return '\nFill this chat’s blank Office file with create_word_document, create_spreadsheet or create_presentation for its format. The builder saves its next version. Use newFile:true only for a separate file the user asked for. Once filled, use office_edit.';
}

/**
 * The documents this conversation made, with the tools that change them, in
 * the volatile system block (core/documents/madeDocumentsPrompt.mts), so a
 * follow-up changes the same document.
 * @param {{ documentScope: { made(): import('../../../core/documents/madeDocumentsPrompt.mts').MadeDocument[] }, volatileMessage?: { content?: unknown } | null }} turn
 */
function noteMadeDocuments(turn) {
    const { madeDocumentsNote } = require('../../../core/documents/madeDocumentsPrompt.mts');
    const note = madeDocumentsNote(turn.documentScope.made());
    if (note && turn.volatileMessage && typeof turn.volatileMessage.content === 'string') turn.volatileMessage.content += note;
}

/**
 * The session the entitlement gates read, and the organisation it acts in (as ./toolStackAssembly.js reads it).
 * @param {{ session?: any } | null | undefined} req
 */
function askerOf(req) {
    const session = req?.session ?? null;
    return { session, req: req ?? null, orgId: session?.user?.organizationId || session?.user?.orgId || null };
}

/**
 * A chat in a project: the meeting notes linked to the project, named in the
 * volatile system block, and read_project_meeting to read one
 * (projects/workTools.mts). Only for the project this turn validated
 * (./promptContext.js projectContextFor); the tool call takes that project from
 * the turn (./toolContext.js), never from the model.
 * @param {{ validProjectId?: unknown, req?: { session?: any } | null, directChatTools?: Array<{ function?: { name?: string } }>, volatileMessage?: { content?: unknown } | null }} turn
 * @param {string} userId
 * @param {typeof import('../../../projects/workTools.mts').projectMeetingsForChat} [forChat]
 */
async function offerProjectMeetings(turn, userId, forChat) {
    const projectId = typeof turn.validProjectId === 'string' ? turn.validProjectId : '';
    if (!projectId || !Array.isArray(turn.directChatTools)) return;
    const load = forChat || require('../../../projects/workTools.mts').projectMeetingsForChat;
    const { tools, note } = await load({ userId, projectId, ...askerOf(turn.req) });
    const offered = new Set(turn.directChatTools.map(t => t?.function?.name));
    for (const tool of tools) {
        if (!offered.has(tool.function.name)) turn.directChatTools.push(tool);
    }
    if (note && turn.volatileMessage && typeof turn.volatileMessage.content === 'string') turn.volatileMessage.content += note;
}

/**
 * A selection in the file panel beside the chat (usecases/ai/directChat/fileSelection.mts): resolved
 * against the latest version of that file and scanned by the Privacy Shield like a file's text; the block
 * (turn.fileSelectionBlock) goes in front of the person's message once the input gates ran
 * (./toolLoopSetup.js); the user row keeps only its refs and a stub (turn.fileSelectionRow).
 * Runs after attachment intake, so the scan merges its tokens into this conversation's map, and a file
 * attached to this very message (selected in the panel before it was sent) is found among its kept uploads.
 * @param {{ req: import('express').Request, convId?: string | null, chatFiles: import('../../../core/documents/chatFiles.mts').ChatFile[], persistedAttachments?: unknown[], fileSelectionRow: unknown, fileSelectionBlock?: string | null }} turn
 * @param {string} userId
 * @param {import('../../../usecases/ai/directChat/fileSelection.mts').FileSelectionInput | null | undefined} fileSelection
 */
async function noteFileSelection(turn, userId, fileSelection) {
    if (!fileSelection) return;
    const { resolveFileSelection, defaultFileSelectionDeps } = require('../../../usecases/ai/directChat/fileSelection.mts');
    const scan = async (/** @type {string} */ text, /** @type {string} */ filename) => {
        const { shield } = await require('./attachmentScan').resolveAttachmentShield(turn.req);
        if (!shield) return { text };
        const r = await require('../../../core/dlp/attachmentScanner').scanAttachmentText({ text, filename, orgShield: shield, conversationId: turn.convId || null, allowAsk: false });
        return r.action === 'block' ? { blocked: /** @type {const} */ (true) } : { text: typeof r.text === 'string' ? r.text : text };
    };
    try {
        const out = await resolveFileSelection(fileSelection, { chatFiles: turn.chatFiles, userId, uploads: turn.persistedAttachments }, defaultFileSelectionDeps(scan));
        if (!out) return;
        turn.fileSelectionRow = out.stored;
        turn.fileSelectionBlock = out.block;
    } catch (e) {
        log.warn('[DirectChat] The file selection could not be read:', /** @type {Error} */ (e).message);
    }
}

async function runSetupPhases(turn, body) {
    const { req, send, userId } = turn;
    const {
        message, conversationId, modelTier, history, attachments, disabledMedia, webSearchEnabled,
        notebookspaceContent, notebookspaceSelection, notebookspaceAvailable, sidePanelWebpage, sidePanelDocument,
        projectId, timezone, requestSystemPrompt, activeSkillIds, requestSessionSkills, requestActivatedSessionSkillIds,
        requestedKbIds, webpagePlanExecution, createImage, browseWebEnabled, fileSelection,
    } = body;

    // One read of the stored conversation for the whole setup (usecases/ai/directChat/conversationLoad.mts).
    const loadConversation = createConversationLoader({ conversationId, userId, encryption: encryptionOpts(req) });
    Object.assign(turn, await assembleToolStack({
        loadConversation,
        req, send, userId, conversationId, resolvedTier: turn.resolvedTier, attachments, history, disabledMedia,
        webSearchEnabled, disableSearchOnUpload: turn.disableSearchOnUpload, message, notebookspaceContent,
        activeSkillIds, userOrgForTiers: turn.userOrgForTiers, incognito: turn.incognito, createImage, browseWebEnabled,
        askFormUi: turn.askFormUi, a2uiUi: turn.a2uiUi,
    }));
    turn.filesOnDemand = filesOnDemandFor(turn);

    // `usableKbIds` = the attached knowledge bases this turn was actually
    // ALLOWED to search (client list ∩ kbVisibility ∩ usage_contexts).
    // finalizeTurn persists exactly that, never the raw client list.
    Object.assign(turn, await buildPromptAndHistory({
        req, send, userId, message, conversationId, history, timezone, requestSystemPrompt, activeSkillIds,
        requestedKbIds, projectId, notebookspaceAvailable, notebookspaceContent, notebookspaceSelection,
        sidePanelWebpage, sidePanelDocument, webpagePlanExecution, createImage: createImage === true || (turn.imageSwitchedOff ? false : null), userOrgForTiers: turn.userOrgForTiers,
        orgIdsForTiers: turn.orgIdsForTiers, notebooksEnabled: turn.notebooksEnabled,
        canUseNotebooks: turn.canUseNotebooks, toolCatalogText: turn.toolCatalogText,
        directChatTools: turn.directChatTools, filesOnDemand: turn.filesOnDemand, loadConversation,
    }));
    // Incognito: why the tools that keep something are missing (core/conversation/incognito.mts).
    if (turn.volatileMessage) turn.volatileMessage.content += incognitoPromptNote(turn.incognito);
    // A chat in a project reads the meeting notes linked to it (projects/workTools.mts).
    await offerProjectMeetings(turn, userId);

    // What the document tools may touch this turn: the open document, what
    // this chat made, what the person's own messages point at.
    turn.documentScope = require('../../../core/documents/aiDocumentScope').createDocumentScope({
        sidePanelDocument, history: turn.resolvedHistory, message,
    });
    noteMadeDocuments(turn);
    // An edit or retry starts from the Documents versions its kept history goes on from, not from one a left-out answer made.
    turn.libraryCurrent = await require('../../../core/documents/libraryChatFiles.mts').currentLibraryVersions(turn.resolvedHistory, userId, { conversationId: turn.convId, rows: turn.leftOutRows });
    offerChatFiles(turn, userId);
    announceChatSources(turn, userId);

    const claimedThread = await claimSharedThreadTurn(turn);
    if (!claimedThread) return false;

    Object.assign(turn, await setupSessionSkills({
        req, send, userId, convId: turn.convId, config: turn.config,
        clientHistoryProvided: turn.clientHistoryProvided, modelId: turn.modelId,
        disableSearchOnUpload: turn.disableSearchOnUpload, directChatTools: turn.directChatTools,
        resolvedTier: turn.resolvedTier, requestSessionSkills, requestActivatedSessionSkillIds, message, timezone,
        tier: turn.tier, adapter: turn.adapter, apiKey: turn.apiKey, apiUrl: turn.apiUrl,
        messages: turn.messages, volatileMessage: turn.volatileMessage, autoSelected: modelTier === 'auto',
        // A turn that works on a file goes straight to the file tools: Auto starts no step pipeline for it.
        loadConversation,
        worksOnFile: require('../../../usecases/ai/directChat/sessionBootstrapRule.mts').turnWorksOnFile({ attachments, fileSelection, hasOfficeFile: hasOfficeFile(turn, userId) }),
    }));

    // Reassigns the turn's model/adapter when a Flow stage asked for its own
    // tier; bound here because the tool dispatcher calls it too.
    turn.swapModelForActiveStage = () => swapModelForActiveStage(turn);
    // Run once at the start so a step-1 stage with a tier override picks its
    // model before the first LLM round.
    await turn.swapModelForActiveStage();
    const attachmentIntake = await processAttachmentsAndUserMessage({
        req, res: turn.res, send, userId, convId: turn.convId, conversationId, modelTier, message, attachments,
        adapter: turn.adapter, modelId: turn.modelId, config: turn.config, messages: turn.messages, documentScope: turn.documentScope,
        incognito: turn.incognito, validProjectId: turn.validProjectId,
    });
    if (!attachmentIntake) return false;
    Object.assign(turn, attachmentIntake);
    await noteFileSelection(turn, userId, fileSelection);
    try { await applyMemorySwap(turn, userId); } catch (e) { log.warn('[DirectChat] Memory token swap failed (labels stay):', /** @type {Error} */ (e).message); }

    // NOTE: a previous block here tried to inject TERMINAL_TOOLS
    // (convert_document_to_text, etc.) via require('../../terminal/tools')
    // when Gmail/Drive tools were present. That module does not exist, so the
    // require always threw MODULE_NOT_FOUND and the catch silently swallowed
    // it: dead code that injected nothing, which also let the model believe a
    // generic document-conversion tool existed. Removed. The real
    // path for Gmail attachments is gmail_read_attachment; the system prompt
    // steers the model there (see GMAIL/ATTACHMENT note).
    return true;
}

module.exports = { runSetupPhases, noteFileSelection, offerChatFiles, announceChatSources, filesOnDemandFor, noteMadeDocuments, offerProjectMeetings };
