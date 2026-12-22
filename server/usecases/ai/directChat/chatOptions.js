// @typecheck
/**
 * Direct Chat — the adapter options every call of this turn is made with.
 *
 * Resolves the tier settings into one `chatOptions` object and decides
 * whether OpenAI Responses chaining may be used at all this turn. Sets
 * `turn.chatOptions` and may clear `turn.lastResponseId`. Moved verbatim out
 * of streamTurn.js.
 */

/** @typedef {ReturnType<typeof import('../../../routes/ai/directChat/turnState').createTurnState>} Turn */
/** @typedef {import('../../../core/agentRuntime/chatStream/turnState').ChatMessage} ChatMessage */

const { TIER_DEFAULTS } = require('../../../core/llm/modelResolver');
const log = require('../../../telemetry/log');

// Builder tools write whole files (html/css/js) inside a single
// `webpage_file_write` tool call. On the `fast` tier that's maxTokens=2048 —
// Anthropic stops mid-string and the file ships truncated, leaving the page
// broken. Bump the cap whenever the webpage builder tools are in the tool
// list, regardless of tier, so the AI has room for a realistic file in one
// tool call.
const WEBPAGE_BUILD_MIN_TOKENS = 16384;

/**
 * The options a call on one tier sends, as a normal chat on that tier sends them: the output cap (the tier's
 * stored cap, else its default, held to the model's ceiling), temperature, reasoning effort and summary.
 * `requestReasoningEffort` is the composer's per-turn choice, which wins over the tier's.
 * @param {string} tierKey
 * @param {Record<string, any> | null | undefined} tierSettings the tier's entry in the stored tier map
 * @param {string} modelId
 * @param {{ requestReasoningEffort?: string | null, floor?: number }} [opts]
 */
function tierChatOptions(tierKey, tierSettings, modelId, { requestReasoningEffort = null, floor = 0 } = {}) {
    const settings = tierSettings || {};
    const tierDefaults = TIER_DEFAULTS[tierKey] || TIER_DEFAULTS['fast'];
    const isThinkingModel = String(modelId || '').includes('magistral');
    const defaultMaxTokens = isThinkingModel ? 40960 : tierDefaults.maxTokens;
    // The stored tier map carries no defaults, so an unset cap is the tier's
    // default; 0 is the model's maximum, and every cap is held to the model's
    // own ceiling (core/llm/outputBudget.mts).
    const { outputBudget } = require('../../../core/llm/outputBudget.mts');
    const stored = typeof settings.maxTokens === 'number' && settings.maxTokens >= 0 ? settings.maxTokens : null;
    return {
        ...(settings.modelId === modelId && settings.serviceTier ? { serviceTier: settings.serviceTier } : {}),
        maxTokens: outputBudget(modelId, stored ?? defaultMaxTokens, { floor, fromDefault: stored === null }),
        temperature: settings.temperature !== undefined ? settings.temperature : tierDefaults.temperature,
        // Accepts: 'none' (disabled), 'low', 'medium', 'high', 'xhigh', 'max'.
        reasoningEffort: requestReasoningEffort || settings.reasoningEffort || tierDefaults.reasoningEffort || undefined,
        reasoningSummary: settings.reasoningSummary !== undefined ? settings.reasoningSummary : (tierDefaults.reasoningSummary || false),
        budgetTokens: settings.budgetTokens || undefined,
    };
}

/**
 * The options this turn sends on one tier: the tier's own, the composer's per-turn effort over the tier default, and
 * the output floor of the webpage builder. An Investigate writer on another tier uses it too (research/researchWriter.mts).
 * @param {Pick<Turn, 'directChatTools' | 'tiers' | 'requestReasoningEffort'>} turn
 * @param {string} tierKey
 * @param {string} modelId
 */
function turnTierChatOptions(turn, tierKey, modelId) {
    const wantsWebpageBuilder = /** @type {{ function?: { name?: string } }[]} */ (turn.directChatTools).some(t => t?.function?.name === 'webpage_file_write');
    return tierChatOptions(tierKey, turn.tiers[tierKey], modelId, {
        requestReasoningEffort: turn.requestReasoningEffort,
        floor: wantsWebpageBuilder ? WEBPAGE_BUILD_MIN_TOKENS : 0,
    });
}

/** @param {Turn} turn */
function buildChatOptions(turn) {
    const tierOptions = turnTierChatOptions(turn, turn.resolvedTier, turn.modelId);

    // OpenAI Responses chaining must never hide file context: a chained
    // request sends only the last user message, so the hydrated
    // extractedText blocks from history are never transmitted — the file
    // then silently depends on opaque provider-side state (which every
    // tool-turn reset rebuilds from OUR local reconstruction). With any
    // attachment in play, force the full hydrated history: same behavior
    // as the Azure (store:false) path, which has always been correct.
    if (turn.lastResponseId) {
        const { shouldDisableResponsesChaining } = require('../../../core/conversation/historyMerge');
        const attachmentContext =
            turn.persistedAttachments.length > 0 ||
            (Array.isArray(turn.resolvedHistory) && /** @type {ChatMessage[]} */ (turn.resolvedHistory).some(m => Array.isArray(m?.attachments) && m.attachments.length > 0));
        if (shouldDisableResponsesChaining({ clientHistoryProvided: turn.clientHistoryProvided, attachmentContext })) {
            log.info('[DirectChat] Attachment context — Responses chaining disabled for this turn');
            turn.lastResponseId = null;
        }
    }

    turn.chatOptions = {
        // Carried into every adapter.chat/adapter.stream call below (they
        // all spread chatOptions), so one listener above cancels the whole
        // turn — including the request in flight to the model.
        signal: turn.clientAbort.signal,
        ...tierOptions,
        // OpenAI Responses API chaining — skip re-uploading full history
        previousResponseId: turn.lastResponseId || undefined,
        // Prompt-cache routing per conversation, the key the agent runtime
        // uses too: before GPT-5.6, OpenAI and Azure route the cache by it
        // (Mistral reads the same `conv-` key). An opaque internal id only.
        promptCacheKey: turn.convId ? `conv-${turn.convId}` : undefined,
        // Scopes a shared self-hosted prefix cache to the organisation
        // (providers/localCacheSalt.mts); only the vLLM adapter reads it.
        orgId: turn.userOrgId || undefined,
    };
}

module.exports = { buildChatOptions, tierChatOptions, turnTierChatOptions };
