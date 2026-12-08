// @typecheck
/**
 * Direct Chat — the per-round decisions the streamed turn takes from its own
 * live state: where the volatile system block sits, what the step-machine
 * guard writes onto it, and whether the non-streaming tool pre-check runs.
 *
 * All of them read `turn.adapter` / `turn.config`, which swapModelForActiveStage
 * reassigns mid-turn, so each is a function OF the turn and never a constant
 * computed once. They were closures inside the route handler; here they can be
 * exercised without a request, which is the only way to prove that the guard
 * replaces its tail instead of growing it.
 */

const log = require('../../../telemetry/log');
const { isLocalProviderType, localAdapters } = require('../../../core/providers');
const { toolSetFingerprint, systemPrefixFingerprint } = require('../../../core/llm/promptCacheStability');
const { placeVolatileBlock, hoistVolatileBlock, supportsLateSystemBlock } = require('../../../core/llm/promptLayout');

// Providers whose stream path parses tool calls through their own SDK. Kept
// for callers that name them; the pre-check no longer depends on this list.
const SDK_TYPES = ['google', 'openai', 'claude', 'mistral'];

/**
 * Is this turn talking to a self-hosted runtime?
 *
 * Both halves matter: the stored provider type covers a configured runtime,
 * the adapter identity covers the ones the URL heuristic guessed (those have
 * no stored type).
 */
function adapterIsLocal(turn) {
    const { config, adapter } = turn;
    return isLocalProviderType(config?.providerType) || Object.values(localAdapters).includes(adapter);
}

/**
 * Skip the non-streaming tool pre-check?
 *
 * The pre-check bought a chance to downgrade the step-machine toolChoice
 * before streaming; every stream call now retries once with toolChoice 'auto'
 * on the same bad-shape error, and the streamed loop mirrors the step-machine
 * bookkeeping round for round. Its cost is one whole thrown-away generation
 * per turn (measured 2026-09-11 on a single-slot llama.cpp server: ~29 s on a
 * 4.3k-token prompt), and every adapter's stream path parses tool calls:
 * the SDK adapters through their SDK, BaseProvider (Scaleway, IONOS) in its
 * SSE parser, Vertex through GoogleProvider, Azure through OpenAIProvider.
 * So it is skipped by default; an adapter that cannot parse tool calls from
 * its stream says so with `streamParsesToolCalls = false`.
 */
function skipToolPrecheck(turn) {
    const { adapter, modelId, chatOptions } = turn;
    if (adapter?.shouldUseResponsesApi?.(modelId, chatOptions)) return true;
    return adapter?.streamParsesToolCalls !== false;
}

/**
 * Put the volatile block where this turn's provider wants it.
 *
 * Behind the history for anything that extracts or folds system messages —
 * a self-hosted prefix cache then keeps the stable prompt AND the history and
 * only re-reads the folded volatile+user tail. Back at index 1 for the rest
 * (Scaleway's strict chat templates). Idempotent, so the caller re-runs it
 * before every stream call: the adapter can change mid-turn.
 */
function layoutVolatile(turn) {
    const { messages, volatileMessage, config } = turn;
    if (!volatileMessage) return;
    if (supportsLateSystemBlock(config?.providerType, { isLocal: adapterIsLocal(turn) })) {
        placeVolatileBlock(messages, volatileMessage);
    } else {
        hoistVolatileBlock(messages, volatileMessage);
    }
}

/**
 * The step-machine guard's writer: `base + guard`, REPLACED every round.
 *
 * The guard text interpolates roundsInCurrentStep, so it differs every round.
 * Appending it would grow the block for the whole turn — and it would be appended
 * to messages[0], the provider-cached prefix, so every round would re-read the entire
 * prompt on a self-hosted model. `capture()` re-reads the base after the block
 * was moved behind the history; a null/empty guard restores exactly that base.
 *
 * @param {{ volatileMessage?: { content: string } | null }} turn the live turn state (read on every call — the block is
 *   replaced wholesale by a mid-turn adapter swap)
 * @returns {{ set: (text: string|null) => void, capture: () => void }}
 */
function createVolatileGuard(turn) {
    /** @type {string | null} */
    let base = null;
    return {
        /**
         * @param {string | null} text
         */
        set(text) {
            const { volatileMessage } = turn;
            if (!volatileMessage) return;
            if (base === null) base = volatileMessage.content;
            volatileMessage.content = base + (text || '');
        },
        capture() {
            base = turn.volatileMessage ? turn.volatileMessage.content : null;
        },
    };
}

/**
 * Log this turn's cacheable prefix: the same fingerprint on consecutive turns
 * of a conversation is what a prefix cache needs, and a drifting one names the
 * culprit in the app log instead of on the latency.
 * @param {{ messages: Array<{ content?: unknown }>, volatileMessage?: { content: string } | null, directChatTools?: Parameters<typeof toolSetFingerprint>[0] }} turn
 * @param {string} label
 */
function traceStablePrefix(turn, label) {
    const { messages, volatileMessage, directChatTools } = turn;
    const sys = typeof messages?.[0]?.content === 'string' ? messages[0].content : '';
    log.info(`[DirectChat] prefix ${label}: system=${systemPrefixFingerprint(sys)} tools=${toolSetFingerprint(directChatTools)} volatileAt=${messages.indexOf(volatileMessage)}/${messages.length}`);
}

module.exports = { adapterIsLocal, skipToolPrecheck, layoutVolatile, createVolatileGuard, traceStablePrefix, SDK_TYPES };

/** @typedef {ReturnType<typeof import('../../../routes/ai/directChat/turnState').createTurnState>} Turn */
