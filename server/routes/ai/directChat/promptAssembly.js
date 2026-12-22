// @typecheck strict
/**
 * Direct Chat — system-prompt and message-array assembly: the stable/volatile
 * system-block split, tool hints, project instructions + KB retrieval,
 * attached KBs, memory injection (with PII scrub), house style, notebook and
 * side-panel webpage context, skills injection, the Now: timestamp,
 * capability-honesty addenda and conversation-history resolution/hydration.
 * The context blocks are built in promptContext.js, the history in
 * promptHistory.js; this file decides which block goes where.
 */

const configStore = require('../../../stores/configStore');
const { emitMemoryUsed } = require('../../../core/memory/memoryUsed');
const { protectMemoryContext } = require('../../../usecases/ai/directChat/memoryProtection');
const { buildToolHint } = require('../../../core/integrations/integrationTools');
const { emitPhase, emitPhaseEnd } = require('../../../core/agentRuntime/phaseEvents');
const { defaultSystemPrompt } = require('../../../usecases/ai/directChat/systemPrompt');
const { formatLocalNow } = require('../../../core/llm/clock');
const { surfaceGuidanceFor } = require('../../../core/conversation/surfaceGuidance.mts');
const {
    makeKbPassagesText, resolveProjectFor, projectContextFor, attachedKbContext, retrieveMemories, houseStyleContextFor,
    notebookContextFor, sidePanelContext, skillsContextFor, capabilityContextFor,
} = require('./promptContext');
const { resolveHistory, appendHistory } = require('./promptHistory');
const { projectDescriptionContext } = require('../../../projects/projectDescriptionContext');

/**
 * The stable head of the system prompt. the style layer is appended
 * unconditionally (custom admin prompts included). `basePrompt` opens the
 * CACHED system block, so it carries no date: a `Today is …` here, ahead of the tool hint,
 * would rewrite the whole prefix at midnight. The date rides the volatile
 * block next to the `Now:` line. The default prompt carries the web page
 * builder rules only when create_webpage is among this chat's tools. The card
 * and form rules (core/conversation/surfaceGuidance.mts) close the head for
 * the same reason the style layer does: an organisation's own prompt replaces
 * the default, and the tools are offered all the same. They depend on the
 * tool NAMES only, so the head stays byte-stable on one client.
 * `getConfig`: seam for tests; the default reads the stored setting.
 * @param {{ requestSystemPrompt?: string | null, notebooksEnabled?: boolean, tools?: ReadonlyArray<{ function?: { name?: unknown } | null }>, getConfig?: (key: string) => Promise<unknown> }} p
 * @returns {Promise<string>}
 */
async function basePromptFor({ requestSystemPrompt, notebooksEnabled, tools = [], getConfig = configStore.getConfig }) {
    const webpageBuilder = tools.some((t) => t.function?.name === 'create_webpage');
    const customPrompt = /** @type {string | null | undefined} */ (await getConfig('direct_chat_system_prompt'));
    let systemPromptText = customPrompt || defaultSystemPrompt({ webpageBuilder });
    // Strip notebook instructions from prompt when feature is disabled
    if (!notebooksEnabled) {
        systemPromptText = systemPromptText.replace(/\n*When the user has a notebook open[^\n]*\n*/g, '\n');
    }
    const { buildWritingStyleAddendum, buildResponseLanguageRule } = require('../../../core/llm/promptStyle');
    return (requestSystemPrompt ? requestSystemPrompt + '\n\n' : '')
        + systemPromptText
        + buildWritingStyleAddendum()
        + buildResponseLanguageRule()
        // A round that only showed cards ends a direct-chat turn: the card rules say so while that is switched on.
        + surfaceGuidanceFor(tools, { cardEndsTurn: require('../../../usecases/ai/directChat/cardTurnEnd.mts').endTurnAfterCardEnabled() });
}

/**
 * Plan-execution turn: the user clicked Approve & build on a previously
 * proposed webpage plan. Authorise the AI to proceed straight to
 * webpage_file_* / create_webpage without proposing a new plan (the
 * propose_webpage_plan tool is also stripped from the toolset). It rides on
 * the volatile block: a third leading system message hangs llama-server
 * outright (local.js), and this text is one-turn-only anyway.
 * @param {{ action?: string, planId?: string } | null | undefined} webpagePlanExecution
 * @returns {string}
 */
function planExecutionNote(webpagePlanExecution) {
    if (!(webpagePlanExecution && webpagePlanExecution.action === 'execute' && webpagePlanExecution.planId)) return '';
    return `\n\nThe user APPROVED your previously proposed webpage plan (planId=${webpagePlanExecution.planId}). Execute it now using create_webpage / webpage_file_write / webpage_file_replace / webpage_file_patch. Do NOT call propose_webpage_plan again — the plan is already locked in.`;
}

/**
 * The composer's Image switch for this message, on the volatile block like the plan note. On: what the person typed
 * describes the image to make. Off (`false`, and the image tool was taken out for it): Bee says where to switch it
 * on instead of making one. `null`: a client without the switch, nothing is said.
 * @param {boolean | null | undefined} createImage
 * @returns {string}
 */
function imageRequestNote(createImage) {
    if (createImage === false) return "\n\nImage is switched off for this message, so the image tool is not offered. Only if the user asks for an image: answer in one short, friendly line in the user's language that they can switch on Image under + in the message box and send the request again. Say it as a tip, not as a refusal: no apology, and no image drawn or described another way. Otherwise ignore this note.";
    if (createImage !== true) return '';
    return '\n\nThe user has Image switched on: when this message describes or asks for an image, or asks to change the last one, make one image with the image tool, using their message as the description (and any attached files as material), and answer with the image and at most a short line about it. A message that is clearly about something else (a thank-you, a question) gets a normal answer and no image. The image tool is available for this message: an earlier answer in this conversation that told the user to switch Image on is out of date, so never repeat that tip here.';
}

/**
 * Whether the person administers their organisation or the server: they can switch a feature on themselves.
 * @param {import('express').Request} req
 */
function isAdministrator(req) {
    const user = /** @type {{ role?: string, orgRole?: string } | undefined} */ (req?.session?.user);
    if (!user) return false;
    // The org-admin roles of auth/permissionsCatalog.js isOrgAdminRole (not required here: it needs the wired permission deps).
    return user.role === 'admin' || user.orgRole === 'org_admin' || user.orgRole === 'admin';
}

/**
 * Build the two system messages and the history.
 *
 * The system prompt is split into two messages so per-provider caching can
 * place a long-lived breakpoint on the stable portion. Everything that varies
 * per turn goes in the second message: a single changing byte in the first
 * invalidates the entire cached prefix.
 *   1. stable: identity / tool hint / house style / notebook rules / project
 *      instructions / skills / capability honesty
 *   2. volatile: timestamp, today's date, retrieved memories, per-query KB
 *      chunks, notebook selection, side-panel page content
 * Providers that join system messages (Gemini, OpenAI Responses) still see
 * the same effective prompt; Claude's extractSystem emits per-message blocks
 * with the right cache_control on the stable one.
 *
 * The volatile block is a NAMED object (`volatileMessage`) returned alongside
 * `messages`: every later per-turn addendum (PII tokens, moderation flag,
 * session-skill state, step-machine guard) appends to it, and the turn
 * handler moves it behind the history just before the first model call
 * (core/llm/promptLayout.js) so a self-hosted prefix cache keeps the history
 * too. It stays at index 1 here because compaction hoists system messages in
 * order and several checks read messages[0].role === 'system'.
 *
 * Attached KBs: what this turn may search comes from the REQUEST, never from
 * the stored column. `direct_conversations.knowledge_base_ids` remembers the
 * selection so the composer can restore it; it is NOT read back here: today's
 * web and mobile clients OMIT the key when the list is empty, so "fall back to
 * what is stored" would turn "I unticked every base" into "keep answering
 * from them". The access rule is core/kb/kbVisibility, one answer on every
 * surface (the hand-rolled copy here once read `orgIdsForTiers === null` as
 * super admin and let any base through).
 * `filesOnDemand`: earlier files are listed and read with read_file instead
 * of replayed (promptHistory.js, core/documents/chatFiles.mts).
 * @param {{ req: import('express').Request, send: ReturnType<typeof import('../../../core/http/sseHelpers').openSse>['send'], userId: string, message: string, conversationId?: string | null, history?: Parameters<typeof resolveHistory>[0]['history'], timezone?: Parameters<typeof formatLocalNow>[0], requestSystemPrompt?: string | null, activeSkillIds?: string[] | null, requestedKbIds?: string[] | null, projectId?: string | null, notebookspaceAvailable?: boolean | null, notebookspaceContent?: string | null, notebookspaceSelection?: string | null, sidePanelWebpage?: Parameters<typeof sidePanelContext>[0]['sidePanelWebpage'], sidePanelDocument?: Parameters<typeof sidePanelContext>[0]['sidePanelDocument'], webpagePlanExecution?: Parameters<typeof planExecutionNote>[0], createImage?: boolean | null, userOrgForTiers?: string | null, orgIdsForTiers?: Parameters<typeof attachedKbContext>[0]['orgIdsForTiers'], notebooksEnabled?: boolean, canUseNotebooks?: boolean, toolCatalogText: string, directChatTools: Parameters<typeof capabilityContextFor>[0], filesOnDemand?: boolean, loadConversation?: import('../../../usecases/ai/directChat/conversationLoad.mts').ConversationLoader | null }} p
 */
async function buildPromptAndHistory({ req, send, userId, message, conversationId, history, timezone, requestSystemPrompt, activeSkillIds, requestedKbIds, projectId, notebookspaceAvailable, notebookspaceContent, notebookspaceSelection, sidePanelWebpage, sidePanelDocument, webpagePlanExecution, createImage = null, userOrgForTiers, orgIdsForTiers, notebooksEnabled, canUseNotebooks, toolCatalogText, directChatTools, filesOnDemand = false, loadConversation = null }) {
    emitPhase(send, 'building_prompt');
    const _spT = Date.now();
    const today = new Date().toLocaleDateString('en-US', { weekday: 'long', year: 'numeric', month: 'long', day: 'numeric' });
    const basePrompt = await basePromptFor({ requestSystemPrompt, notebooksEnabled, tools: directChatTools });
    // Per-turn system context, kept out of the first system block so the 1h
    // cache breakpoint the Claude adapter places there stays valid for the
    // whole conversation (core/agentRuntime/contextBuilder.js has the contract).
    let volatileContext = `\n\nToday is ${today}.`;
    // With disclosure on, buildToolHint only describes the eager/loaded tools
    // still in directChatTools; toolCatalogText advertises the rest.
    const toolHint = (await buildToolHint(directChatTools, userId)) + toolCatalogText;
    const kbPassagesText = makeKbPassagesText({ userOrgForTiers, userId, req });

    // KB query log: both searches register on `queryLogs`; the stream route finishes them with the answer.
    const queryLogs = {};
    const queryLog = { channel: /** @type {const} */ ('direct_chat'), channelRef: { conversationId: conversationId || null }, orgId: userOrgForTiers || null, userId };
    // The source cards of the injected passages: sent as `kb_sources` and kept for the assistant row.
    /** @type {any[]} */
    const kbSources = [];
    /** @type {any[]} */
    const projectSources = [];
    /** @type {any[]} */
    const attachedSources = [];

    // The project is resolved first (one lookup): memory recall needs the
    // VALIDATED id. Then every context step runs at once, and the prompt is
    // joined afterwards in the fixed order below, so the bytes (and the
    // provider's prompt cache) do not depend on which step finished first.
    const resolvedProject = await resolveProjectFor(userId, projectId);
    const validProjectId = resolvedProject?.projectId || null;
    const descriptionContext = resolvedProject ? projectDescriptionContext(/** @type {{ description?: string }} */ (resolvedProject.project).description) : '';
    const recallMemory = async () => {
        const memory = await retrieveMemories({ req, send, userId, message, userOrgForTiers, validProjectId });
        const t0 = Date.now();
        // Who the user is (from the account) goes in front, then the memory block
        // is tokenised or scrubbed (memoryProtection.js). A first message of a new
        // chat has no conversation id yet: the block carries labels now and is
        // swapped for reversible tokens once the id exists (applyMemorySwap).
        try {
            const prot = await protectMemoryContext({
                memoryContext: descriptionContext + memory.memoryContext, userId, conversationId,
                resolveShield: async () => {
                    const { resolveTurnShield } = require('./inputShield');
                    const resolved = await resolveTurnShield(req, { userOrgId: userOrgForTiers || null, userId });
                    return resolved.orgShield;
                },
            });
            if (!prot.memoryContext) memory.memoryUsed = [];
            if (memory.memoryUsed.length) emitMemoryUsed(send, memory.memoryUsed);
            return { memory, ...prot };
        } finally {
            if (memory.recalled) emitPhaseEnd(send, 'memory_lookup', Date.now() - t0);
        }
    };
    const [project, attached, { memory, memoryContext, memorySwap }, houseStyleContext, sidePanelText, skillsContext, historyResult] = await Promise.all([
        projectContextFor({ req, userId, projectId, message, kbPassagesText, queryLog, queryLogs, send, kbSources: projectSources, resolved: resolvedProject }),
        attachedKbContext({ req, userId, message, requestedKbIds, orgIdsForTiers, kbPassagesText, queryLog, queryLogs, send, kbSources: attachedSources }),
        recallMemory(),
        houseStyleContextFor(userOrgForTiers),
        sidePanelContext({ sidePanelWebpage, sidePanelDocument, userId }),
        skillsContextFor({ activeSkillIds, userOrgForTiers, userId, conversationId, directChatTools }),
        resolveHistory({ req, userId, conversationId, history, loadConversation }),
    ]);
    const { addCitations } = require('../../../core/kb/citation');
    addCitations(kbSources, projectSources);
    addCitations(kbSources, attachedSources);
    volatileContext += project.volatile;
    volatileContext += attached.volatile;
    const notebook = notebookContextFor({ canUseNotebooks, notebookspaceAvailable, notebookspaceContent, notebookspaceSelection });
    volatileContext += notebook.volatile;
    volatileContext += sidePanelText;

    // Local time with explicit UTC offset, at MINUTE resolution (see
    // core/llm/clock.js for why seconds were the enemy of every prompt cache
    // in front of a self-hosted model).
    const _nowStr = formatLocalNow(timezone);
    const capabilityContext = capabilityContextFor(directChatTools, { imageSwitchedOff: createImage === false, isAdmin: isAdministrator(req) });

    emitPhaseEnd(send, 'building_prompt', Date.now() - _spT);
    const volatileMessage = { role: 'system', content: `Now: ${_nowStr}` + volatileContext + memoryContext };
    const messages = [
        { role: 'system', content: basePrompt + toolHint + houseStyleContext + notebook.stable + project.stable + skillsContext + capabilityContext },
        volatileMessage,
    ];
    // "Image on" asks for an image only where the image tool is offered: a retry or an edit can still carry the
    // switch after images went away for this person, and the note would promise a tool the model does not have.
    const imageToolOffered = directChatTools.some(t => t.function?.name === 'generate_image');
    volatileMessage.content += planExecutionNote(webpagePlanExecution) + imageRequestNote(createImage === true && !imageToolOffered ? null : createImage);

    const { resolvedHistory, clientHistoryProvided, leftOutRows } = historyResult;
    await appendHistory(messages, resolvedHistory, userId, { filesOnDemand });
    return {
        messages, volatileMessage, resolvedHistory, clientHistoryProvided, leftOutRows, validProjectId: project.validProjectId,
        extractMemoriesEnabled: project.extractMemoriesEnabled, usableKbIds: attached.usableKbIds,
        memoryPolicy: memory.memoryPolicy, memoryUsed: memory.memoryUsed, memorySwap, queryLogs, kbSources,
    };
}

/**
 * Swap the label-scrubbed memory block of a brand-new chat for reversible
 * conversation tokens, now that the conversation exists. Runs before the
 * input gates, so the token-preservation addendum is built from a map that
 * already holds the memory tokens. Labels stay on any failure.
 * @param {Pick<Awaited<ReturnType<typeof buildPromptAndHistory>>, 'memorySwap' | 'volatileMessage'> & { convId?: string | null }} turn
 * @param {string} userId
 * @returns {Promise<boolean>}
 */
async function applyMemorySwap(turn, userId) {
    const swap = turn.memorySwap;
    turn.memorySwap = null;
    if (!swap || !turn.convId || !turn.volatileMessage || typeof turn.volatileMessage.content !== 'string') return false;
    const { tokenizeMemoryContext } = require('../../../core/memory/scrubMemoryContext');
    const r = await tokenizeMemoryContext(swap.raw, swap.orgShield, { conversationId: turn.convId, userId, knownEntities: swap.knownEntities || [] });
    if (r.mode !== 'tokens' || !turn.volatileMessage.content.includes(swap.labelled)) return false;
    turn.volatileMessage.content = turn.volatileMessage.content.replace(swap.labelled, () => r.text);
    return true;
}

module.exports = { buildPromptAndHistory, applyMemorySwap, basePromptFor };

