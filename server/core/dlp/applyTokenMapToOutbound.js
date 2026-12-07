/** @typedef {import('../swarms/swarmWorkerRound').WorkerMessage} WorkerMessage */
/** @typedef {import('../agentRuntime/chatStream/turnState').ChatMessage} ChatMessage */
/** @typedef {import('../../utils/messageUtils').WireMessage} WireMessage */
// @typecheck
/**
 * Outbound-prompt safety guard.
 *
 * One invariant for every LLM call site: when a conversation has any
 * tokens in its `pii_token_map`, no string we hand to the model may contain
 * those tokens' real values. Whatever channel the content arrived through —
 * stored history, memory injection, compaction summary, edit/retry
 * `historyOverride`, notebook/webpage context, KB chunks, tool results — we
 * funnel it through this helper right before the provider stream and
 * substitute each known real value with its already-minted token.
 *
 * What this is NOT:
 *   - It does NOT run PII detection on the AI's reply (forbidden by spec).
 *   - It does NOT mint new tokens. It only uses what `tokenizeText` already
 *     produced on earlier turns.
 *   - It does NOT mutate the caller's messages array. Returns a new copy.
 *
 * Idempotent: re-running on already-tokenised content is a no-op. Safe to
 * call when conversationId is null or the conv map is empty (returns the
 * inputs unchanged in O(1)).
 */

const { getConversationTokenMap } = require('./dlpRunner');
const { carryReasoningReplay } = require('../providers/reasoningReplay.mts');

function _escapeRegex(s) {
    return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Build a value→token replacer from a `{ token: realValue }` map. Returns
 * `null` when the map has nothing usable so callers can short-circuit.
 *
 * Values are sorted longest-first so a long value ("Tomsmit@beeflow.com") is
 * replaced before any substring it contains ("Tom"). Skips empty/non-string
 * values defensively.
 */
function buildReverseReplacer(convMap) {
    const entries = Object.entries(convMap || {})
        .filter(([, v]) => typeof v === 'string' && v.length > 0)
        .sort((a, b) => b[1].length - a[1].length);
    if (entries.length === 0) return null;
    return (text) => {
        if (typeof text !== 'string' || !text) return text;
        let out = text;
        for (const [token, value] of entries) {
            if (out.indexOf(value) === -1) continue;
            out = out.replace(new RegExp(_escapeRegex(value), 'g'), token);
        }
        return out;
    };
}

/**
 * Re-tokenise a message's stored reasoning parts.
 *
 * Two reasons this is not optional once thinking blocks are replayed:
 *
 *   1. PRIVACY. The model saw a TOKENISED prompt, so the reasoning it produced
 *      refers to `[email_1]`, not the real address. Persistence then restores
 *      the tokens to real values for the UI (chatStream: `_restoreTH`). Sending
 *      that stored text back would push real personal data to the provider —
 *      the exact leak this module exists to close.
 *
 *   2. IT IS ALSO WHAT MAKES THE SIGNATURE VALID. Anthropic signed the
 *      tokenised text it emitted. Replaying the restored text is a different
 *      string, so verification fails and the turn 400s. Re-tokenising restores
 *      the block to precisely what was signed.
 */
function _applyToThinking(thinking, replace) {
    if (!Array.isArray(thinking)) return thinking;
    return thinking.map(part => (part && typeof part.text === 'string' && part.text)
        ? { ...part, text: replace(part.text) }
        : part);
}

function _applyToContent(content, replace, role) {
    if (typeof content === 'string') return replace(content);
    if (Array.isArray(content)) {
        return content.map(part => {
            if (!part || typeof part !== 'object') return part;
            if (part.type === 'text' && typeof part.text === 'string') {
                return { ...part, text: replace(part.text) };
            }
            return part;
        });
    }
    if (content === null || content === undefined) return content;
    // An unhandled shape here is not cosmetic: returning it untouched means the
    // guard SILENTLY does not run, so any real value inside it reaches the
    // provider. Flatten it to the wire shape first (which also logs), then
    // substitute — the invariant at the top of this file has no exceptions.
    const { coerceWireContent } = require('../../utils/messageUtils');
    const flattened = coerceWireContent(content, role);
    return typeof flattened === 'string' ? replace(flattened) : flattened;
}

/**
 * Re-tokenise every string about to be handed to the LLM.
 *
 * @param {{ conversationId: string|null, systemPrompt: string|null, messages: Array }} params
 *   `conversationId`: Used to look up the conv token map. null/empty → no-op; `systemPrompt`: Outbound
 *   system prompt (re-tokenised in place); `messages`: Outbound `messages` array. Each entry's
 *   `content` (string or content-block array) is re-tokenised
 * @returns {{ systemPrompt: string|null, messages: Array }}
 */
function applyTokenMapToOutbound({ conversationId, systemPrompt, messages }) {
    const map = conversationId ? (getConversationTokenMap(conversationId) || {}) : {};
    const replace = buildReverseReplacer(map);
    if (!replace) return { systemPrompt, messages: messages || [] };
    return {
        systemPrompt: typeof systemPrompt === 'string' ? replace(systemPrompt) : systemPrompt,
        messages: (messages || []).map(m => ({
            ...m,
            content: _applyToContent(m.content, replace, m.role),
            ...(m.thinking ? { thinking: _applyToThinking(m.thinking, replace) } : {}),
        })),
    };
}

/** @typedef {{ conversationId?: string | null | undefined, messages?: WorkerMessage[] | ChatMessage[] | WireMessage[] }} ApplyTokenMapToMessagesArgs */
/**
 * Convenience for call sites that already have a single OpenAI-shape messages
 * array (system at index 0, then user/assistant/tool). Returns a new array;
 * does not mutate the input.
 * @param {ApplyTokenMapToMessagesArgs} param0
 */
function applyTokenMapToMessages({ conversationId, messages }) {
    const map = conversationId ? (getConversationTokenMap(conversationId) || {}) : {};
    const replace = buildReverseReplacer(map);
    if (!replace) return messages || [];
    // The spread drops the turn-scoped (non-enumerable) reasoning replay
    // fields; carry them over so OpenAI's encrypted reasoning still goes back.
    return (messages || []).map(m => carryReasoningReplay(m, {
        ...m,
        content: _applyToContent(m.content, replace, m.role),
        ...(m.thinking ? { thinking: _applyToThinking(m.thinking, replace) } : {}),
    }));
}

/**
 * Reverse direction (token → real value) for OUTBOUND tool-call arguments.
 *
 * DLP tokenises sensitive values in the user prompt into placeholders like
 * `[email_1]` and instructs the model to echo them verbatim. The streamed text
 * reply and tool RESULTS are un-tokenised before the user sees them, but the
 * arguments the model passes INTO a write-side tool (docs/sheets/gmail/calendar)
 * were never restored — so `[email_1]` was written verbatim into the Google Doc
 * (BFSF-171). This deep-walks the parsed args object and restores every string.
 *
 * Apply the tool policy to the restored arguments before dispatch.
 */
function untokeniseToolArgs(args, convMap) {
    if (!convMap || !Object.keys(convMap).length) return args;
    const { restoreTokens } = require('../privacy/piiDetection');
    const walk = (v) => {
        if (typeof v === 'string') return restoreTokens(v, convMap);
        if (Array.isArray(v)) return v.map(walk);
        if (v && typeof v === 'object') {
            const out = {};
            for (const k of Object.keys(v)) out[k] = walk(v[k]);
            return out;
        }
        return v;
    };
    return walk(args);
}

module.exports = { applyTokenMapToOutbound, applyTokenMapToMessages, buildReverseReplacer, untokeniseToolArgs };

/** @typedef {{ role?: string, content?: unknown, thinking?: unknown, [key: string]: unknown }} OutboundMessage */
