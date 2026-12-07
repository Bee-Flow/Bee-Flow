// @typecheck
/**
 * Direct Chat end-of-turn: what happens after the turn is saved. The
 * conversation title (generated in the background) and the memory
 * extraction (background, non-blocking). Split out of finalizeTurn.js;
 * behaviour unchanged.
 */

const agentStore = require('../../../stores/agentStore');
const configStore = require('../../../stores/configStore');
const { getProviderForModel } = require('../../../core/aiAgent');
const { getAdapter } = require('../../../core/providers');
const { buildTitleTranscript } = require('./shared');
const log = require('../../../telemetry/log');
const { resolveMemoryPolicy } = require('../../../core/memory/memoryPolicy');
const { bestEffort, fallback } = require('../../../utils/bestEffort');
const { isPlaceholderTitle, titleFromFirstMessage } = require('../../../core/conversation/firstMessageTitle.mts');
const { restoreTokens } = require('../../../utils/piiTokenRestore');

/**
 * The text of a stored user row as the person wrote it: the Privacy Shield's
 * tokens put back from the row's own token map (values the store keeps anyway),
 * nothing a redaction removed.
 * @param {{ content?: unknown, tokenMap?: unknown } | null | undefined} row
 * @returns {string}
 */
function userTextOf(row) {
    const content = row?.content;
    let text = '';
    if (typeof content === 'string') text = content;
    else if (Array.isArray(content)) {
        text = content
            .map((part) => (part && typeof part === 'object' && part.type === 'text' && typeof part.text === 'string' ? part.text : ''))
            .filter(Boolean).join(' ');
    }
    const map = row?.tokenMap && typeof row.tokenMap === 'object' ? /** @type {Record<string, string>} */ (row.tokenMap) : null;
    return map ? restoreTokens(text, map) : text;
}

/**
 * The title a conversation gets from its first user message (null: no words to name it by).
 * @param {Array<{ role?: string, content?: unknown, tokenMap?: unknown }>} messages
 */
function firstMessageTitleOf(messages) {
    const first = (messages || []).find((m) => m && m.role === 'user');
    return first ? titleFromFirstMessage(userTextOf(first)) : null;
}

/**
 * The name of the file a chat was opened on (Bewerken, New: usecases/files/libraryFileChat.mts), which it is called
 * after until a model names it.
 * @param {unknown} title
 * @param {Array<{ role?: string, fileOpen?: unknown }>} messages
 */
function isOpenedFileTitle(title, messages) {
    if (typeof title !== 'string' || !title.trim()) return false;
    return (messages || []).some((m) => m?.role === 'assistant' && /** @type {{ name?: unknown } | null | undefined} */ (m.fileOpen)?.name === title.trim());
}

/**
 * A title nobody chose: the store's placeholder, the name of the file the chat was opened on, or the one taken from the
 * first message. A model title may replace either.
 * @param {unknown} title
 * @param {Array<{ role?: string, content?: unknown, tokenMap?: unknown }>} messages
 */
function titleIsReplaceable(title, messages) {
    if (isPlaceholderTitle(title)) return true;
    if (isOpenedFileTitle(title, messages)) return true;
    const derived = firstMessageTitleOf(messages);
    return !!derived && typeof title === 'string' && title.trim() === derived;
}

/**
 * A chat created by this turn is named after the person's first message right
 * away, before any model is asked: a failed answer leaves a named row, not
 * "New Chat". The text is the one the gates let through (tokens put
 * back, redactions kept out). Best effort: a failure leaves the placeholder.
 * @param {{ convId?: string | null, userId: string, incognito?: boolean, tokenizedMessage?: unknown, piiTokenMap?: unknown,
 *   send: (event: string, data: unknown) => void }} turn
 * @param {{ createdThisTurn: boolean }} opts
 * @param {Pick<TitleDeps, 'agentStore'>} [deps]
 */
async function nameNewChat(turn, { createdThisTurn }, deps = {}) {
    if (!createdThisTurn || turn.incognito || !turn.convId) return null;
    const title = firstMessageTitleOf([{ role: 'user', content: turn.tokenizedMessage, tokenMap: turn.piiTokenMap }]);
    if (!title) return null;
    try {
        await (deps.agentStore || agentStore).updateDirectConversationTitle(turn.convId, title, turn.userId);
        turn.send('title', { title, conversationId: turn.convId });
        return title;
    } catch (err) {
        bestEffort('routes/ai/directChat/finalizeAftercare:nameNewChat', err);
        return null;
    }
}

/**
 * What the title path reads and writes, injectable; each defaults to the real
 * store (the ledger sink to the usage store behind core/llm/surfaceUsage.js).
 * @typedef {{ agentStore?: Pick<typeof agentStore, 'getSystemAgent' | 'updateDirectConversationTitle'>,
 *   configStore?: Pick<typeof configStore, 'getConfig'>,
 *   logUsage?: (entry: object) => Promise<unknown> }} TitleDeps
 */

/**
 * @typedef {{ modelId?: string,
 *   titleAgent: { model?: string } | null,
 *   tiers: Record<string, { modelId?: string } | undefined>,
 *   adapter: import('../../../core/providers/base'),
 *   apiKey: string,
 *   apiUrl: string }} ResolveTitleModelArgs
 * @typedef {{ convId: string, userId: string, userOrgId?: string | null, savedMessages: Array<{ role?: string, content?: unknown }>,
 *   send: (event: string, data: unknown) => void, tiers: ResolveTitleModelArgs['tiers'], modelId?: string,
 *   adapter: ResolveTitleModelArgs['adapter'], apiKey: string, apiUrl: string }} TitleTurn
 */
/**
 * The title model is the dedicated admin model if set, else the system title
 * agent's concrete model, else the EU-aware Fast tier the chat resolves from,
 * else this conversation's model. Resolved exactly like the tier path; the
 * conversation's provider is reused when the model matches.
 * @param {ResolveTitleModelArgs} param0
 * @param {TitleDeps} [deps]
 */
async function resolveTitleModel({ titleAgent, tiers, modelId, adapter, apiKey, apiUrl }, deps = {}) {
    const titleModelCfg = await (deps.configStore || configStore).getConfig('title_generation_model');
    /** @type {string} */
    let titleModelId;
    if (typeof titleModelCfg === 'string' && titleModelCfg.trim()) {
        titleModelId = titleModelCfg.trim();
    } else if (titleAgent?.model && !/^tier:/.test(titleAgent.model)) {
        titleModelId = titleAgent.model;
    } else {
        titleModelId = tiers['fast']?.modelId || modelId;
    }
    let tAdapter = adapter, tApiKey = apiKey, tApiUrl = apiUrl;
    if (titleModelId && titleModelId !== modelId) {
        const tCfg = await getProviderForModel(titleModelId);
        tApiUrl = (tCfg.url || '').replace(/\/+$/, '');
        tAdapter = getAdapter(tCfg.providerType, tApiUrl);
        tApiKey = tCfg.apiKey;
        titleModelId = tCfg.model || titleModelId;
    }
    return { adapter: tAdapter, apiKey: tApiKey, apiUrl: tApiUrl, modelId: titleModelId };
}

/**
 * Generate and store the title; on failure the chat keeps the title from its first message.
 * @param {TitleTurn} turn
 * @param {TitleDeps} [deps]
 */
async function generateTitle({ convId, userId, userOrgId, savedMessages, send, ...modelCtx }, deps = {}) {
    const agents = deps.agentStore || agentStore;
    try {
        const llmClient = require('../../../core/llm/llmClient');
        const titleAgent = await agents.getSystemAgent('system-title-generator');
        const provider = await resolveTitleModel({ titleAgent, ...modelCtx }, deps);
        // Tool-free transcript of the first exchange: what the chat is about, and nothing the model could take as its task.
        const transcript = buildTitleTranscript(savedMessages, 1);
        if (transcript && transcript.trim()) {
            log.info(`[DirectChat] Title: generating with model=${provider.modelId}`);
            const startedAt = Date.now();
            const generated = await llmClient.generateTitleWithProvider(
                provider,
                transcript,
                titleAgent?.system_prompt,
                { maxInputChars: 1600 },
            );
            // The title call is a model call too (source chat_title). The
            // provider path hands back the title only, so the row carries the
            // model and zero tokens: it still says the call happened.
            require('../../../core/llm/surfaceUsage').logSurfaceUsage({
                source: 'chat_title', userId, orgId: userOrgId, model: provider.modelId, startedAt, conversationId: convId,
            }, deps.logUsage ? { logUsage: deps.logUsage } : undefined);
            // The title client answers "New Chat" when the model call failed: then the
            // chat keeps the title from its first message instead.
            const title = isPlaceholderTitle(generated) ? firstMessageTitleOf(savedMessages) : generated;
            if (!title) return;
            // The title is an encryption surface (CONVERSATION_TITLE): its length only.
            log.info(`[DirectChat] Title generated (${String(title).length} chars) for conv ${convId}`);
            await agents.updateDirectConversationTitle(convId, title, userId);
            send('title', { title, conversationId: convId });
        }
    } catch (e) {
        log.error('[DirectChat] Title generation failed:', /** @type {Error} */ (e).message, /** @type {Error} */ (e).stack);
        // The chat keeps (or gets) the title from its first message: never "New Chat".
        const fallbackTitle = firstMessageTitleOf(savedMessages);
        if (fallbackTitle) {
            try { await agents.updateDirectConversationTitle(convId, fallbackTitle, userId); send('title', { title: fallbackTitle, conversationId: convId }); } catch (err) { bestEffort('routes/ai/directChat/finalizeAftercare:generateTitle', err); /* non-fatal */ }
        }
    }
}

/**
 * Conversation title. Generated as soon as there is one complete exchange
 * (waiting for the second reply left single-turn chats "New Chat" forever,
 * BFSF-209), built from the conversation so far (tool-free), and idempotent:
 * only while the title is still a placeholder. NOT awaited: on a single-slot
 * self-hosted server the title is another full prompt evaluation, so it used
 * to hold a finished answer "streaming" for seconds. The client applies
 * `title` whenever it arrives; the route holds the response open for it,
 * bounded, after `done`. Resolves to `{ pendingTitle }`: the (unawaited)
 * generation promise, or null. Wrapped in an object so awaiting this
 * function never waits for the title itself.
 * @param {TitleTurn & { conv: { title?: string } | null, moderationViolation?: unknown }} turn
 * @param {TitleDeps} [deps] the stores and the ledger sink (default: the real ones)
 */
async function scheduleTitle({ conv, savedMessages, moderationViolation, convId, userId, userOrgId, send, tiers, modelId, adapter, apiKey, apiUrl }, deps = {}) {
    const assistantReplies = savedMessages.filter(m => m && m.role === 'assistant').length;
    // Replaceable: still the placeholder, or the title taken from the first message (nameNewChat).
    const titleIsPlaceholder = titleIsReplaceable(conv?.title, savedMessages);
    log.info(`[DirectChat] Title check: assistantReplies=${assistantReplies}, hasTitle=${!!conv.title}, placeholder=${titleIsPlaceholder}, moderationViolation=${!!moderationViolation}`);
    if (!(assistantReplies >= 1 && titleIsPlaceholder)) return { pendingTitle: null };
    if (!moderationViolation) {
        return { pendingTitle: generateTitle({ convId, userId, userOrgId, savedMessages, send, tiers, modelId, adapter, apiKey, apiUrl }, deps) };
    }
    // Moderation violation on a still-unnamed chat: safe generic title.
    const safeTitle = 'New Chat';
    try { await (deps.agentStore || agentStore).updateDirectConversationTitle(convId, safeTitle, userId); } catch (err) { bestEffort('routes/ai/directChat/finalizeAftercare:scheduleTitle', err); /* non-fatal */ }
    send('title', { title: safeTitle, conversationId: convId });
    return { pendingTitle: null };
}

/**
 * Memory extraction (background, non-blocking). ONE extractor
 * (agents/memory/extractor.js), ONE call per turn. The project id is gated on
 * the PROJECT's own extractMemories setting. The extractor's model reads the
 * user message as the chat model got it, tokens included. The extractor puts
 * the values back in what it stores (`restore`), so a memory stays meaningful
 * in a DIFFERENT conversation (the token map is per-conversation): the values
 * are in `user_memories`, local storage, and in no model call (the writer's
 * relation judge reads them label-scrubbed, core/memory/memoryWriter.js). The gate was
 * resolved once in promptAssembly; a moderation violation is applied on top.
 * `deps` (tests): the extractor and the conversation's token map.
 */
async function extractTurnMemories({ req, userId, convId, messages, tokenizedMessage, moderationViolation, memoryPolicy, userOrgForTiers, extractMemoriesEnabled, validProjectId }, deps = {}) {
    const writePolicy = memoryPolicy || await resolveMemoryPolicy({
        userId, orgId: userOrgForTiers || null,
        perChatReadEnabled: req.body?.memoryReadEnabled,
        perChatWriteEnabled: req.body?.memoryWriteEnabled,
    });
    if (moderationViolation || !writePolicy.write) {
        log.info(`[DirectChat] Skipping memory extraction (${moderationViolation ? 'moderation violation' : writePolicy.reason})`);
        return;
    }
    try {
        const memoryExtractor = deps.memoryExtractor || require('../../../agents/memory/extractor');
        let extractionMessages = messages;
        /** @type {((text: string) => string) | null} */
        let restore = null;
        if (typeof tokenizedMessage === 'string' && tokenizedMessage) {
            extractionMessages = [{ role: 'user', content: tokenizedMessage }];
            try {
                const convMap = (deps.getConversationTokenMap || require('../../../core/dlp/dlpRunner').getConversationTokenMap)(convId);
                if (convMap && Object.keys(convMap).length > 0) restore = (text) => restoreTokens(text, convMap);
            } catch (err) { fallback('routes/ai/directChat/finalizeAftercare:extractTurnMemories', err); /* nothing to put back */ }
        }
        memoryExtractor.extractFromConversation(userId, null, extractionMessages, convId, extractMemoriesEnabled ? validProjectId : null, userOrgForTiers || null, { restore })
            .then(extracted => {
                if (extracted.length > 0) {
                    log.info(`[DirectChat] Extracted ${extracted.length} memories`);
                }
            })
            .catch(err => log.error('[DirectChat] Memory extraction failed:', err.message));
    } catch (e) { bestEffort('routes/ai/directChat/finalizeAftercare:extractTurnMemories#2', e); /* extractor load failed */ }
}

module.exports = { scheduleTitle, extractTurnMemories, nameNewChat };

/** @typedef {ReturnType<typeof import('./turnState').createTurnState>} Turn */

/** @typedef {import('../../../core/conversation/historyMerge').HistoryMessage} HistoryMessage */

/** @typedef {Pick<Turn, 'userId' | 'send' | 'tiers' | 'modelId' | 'adapter' | 'apiKey' | 'apiUrl'> & { convId: string, savedMessages: HistoryMessage[] }} TitleCtx */
