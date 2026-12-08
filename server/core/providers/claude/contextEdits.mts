/**
 * Claude adapter: the server-side context-management edits and the beta
 * headers a request needs. Split out of ./params.js, which builds the rest of
 * the request and re-exports these.
 */

import { createRequire } from 'node:module';

const nodeRequire = createRequire(import.meta.url);
const { envInt } = nodeRequire('../../../utils/envNumber.mts') as {
    envInt(name: string, fallback: number, opts?: { min?: number; max?: number }): number;
};

type ToolLike = { name?: string; function?: { name?: string } };
type ContextEditingProvider = { supportsContextEditing(model: string): boolean };
type EditOptions = { _noContextEditing?: boolean; tools?: ToolLike[] };
type BetaParams = { context_management?: unknown; thinking?: { block_binding?: unknown } };

// Server-side context editing (Claude-only): Anthropic clears old tool
// results from the prompt before the model sees it, once a request crosses
// the trigger. Applied entirely on Anthropic's side — our own history and
// persistence are untouched, so it composes with the provider-agnostic
// watermark compaction in core/compaction.js (that handles cross-turn
// history; this handles heavy in-turn tool loops). Escape hatch:
// CLAUDE_CONTEXT_EDITING_DISABLED=1 turns it off without a code change.
export const CONTEXT_EDITING_BETA = 'context-management-2025-06-27';

// Preserved thinking (Fable / Mythos 5.1+, Opus / Sonnet / Haiku 5.5): a
// replayed thinking block is bound to the conversation that produced it, and
// a block whose prefix changed is a 400 by default. Our history is not
// append-only (each turn's volatile block is not kept, see
// claude/lateSystem.mts), so the adapter asks the API to DROP such blocks
// instead; each drop is reported in the response's `input_transformations`.
// Not with `between_tools` (Sonnet 5.5's off-switch takes no other field).
export const THINKING_BINDING_BETA = 'thinking-binding-controls-2026-08-01';
export const CONTEXT_EDITING_DISABLED = process.env.CLAUDE_CONTEXT_EDITING_DISABLED === '1';

// When old tool results are cleared (input tokens of the request), and the
// least a clear must remove. Clearing invalidates the cache from the cleared
// point, so it should happen rarely and in big steps; Anthropic's own default
// trigger is 100K. CLAUDE_CLEAR_TOOL_USES_TRIGGER=0 never clears tool results.
const CLEAR_TOOL_USES_TRIGGER = envInt('CLAUDE_CLEAR_TOOL_USES_TRIGGER', 120000, { min: 0 });
const CLEAR_TOOL_USES_AT_LEAST = envInt('CLAUDE_CLEAR_TOOL_USES_AT_LEAST', 20000, { min: 0 });
// Tools whose results the answer quotes from (retrieval and reads): never
// cleared, or the model can no longer cite what it read earlier.
const KEEP_TOOL_RESULTS = Object.freeze(['kb_search', 'read_file', 'document_read', 'read_url', 'nextcloud_read_file']);

/**
 * How many assistant turns of thinking the API is asked to preserve.
 *
 * 'all' (default) keeps the model's whole reasoning trail in context, which is
 * the point — on Opus 4.6 / Sonnet 4.6 and earlier the API otherwise keeps
 * only the LAST turn. 'off' omits the edit entirely (falls back to the model
 * default); a positive integer caps it for deployments that would rather pay
 * less than let the model re-read every earlier thought.
 *
 * CLAUDE_KEEP_THINKING_TURNS=all | off | <positive integer>
 */
export const KEEP_THINKING_TURNS: 'all' | 'off' | number = (() => {
    const raw = String(process.env.CLAUDE_KEEP_THINKING_TURNS || '').trim().toLowerCase();
    if (raw === 'off' || raw === '0') return 'off';
    if (raw === 'all' || raw === '') return 'all';
    const n = Number.parseInt(raw, 10);
    return Number.isInteger(n) && n > 0 ? n : 'all';
})();

/**
 * The server-side context-management edits, or null for none.
 *
 * This is the LOSSLESS half of context handling and, since local
 * compaction is opt-in (core/llm/contextPolicy.js), the one that normally
 * runs. Anthropic edits the request server-side; our stored conversation is
 * never rewritten, so nothing is destroyed for later turns the way a
 * fast-tier summary destroys it.
 *
 * Two edits, and ORDER MATTERS: `clear_thinking_20251015` must come first
 * when combined, per Anthropic's docs.
 *
 *   1. clear_thinking_20251015, `keep: all`. Not a no-op: on Opus 4.6 /
 *      Sonnet 4.6 and earlier the API's DEFAULT is to keep only the last
 *      turn's thinking and silently drop the rest, which is half of "the
 *      model loses its reasoning in long chats". We replay the blocks
 *      (replayThinkingBlocks) and this stops the server from throwing them
 *      away again. Opus 4.5+/Sonnet 4.6+ already default to keeping
 *      everything, so there it just pins the behaviour.
 *      CLAUDE_KEEP_THINKING_TURNS=<n> caps it for cost-sensitive deployments.
 *
 *   2. clear_tool_uses_20250919, only meaningful with tools in play. Fires
 *      on genuinely heavy tool turns, keeps the recent pairs the model is
 *      actively reasoning about, and clears enough per activation to justify
 *      the cache invalidation at the clear point. `clear_tool_inputs` stays
 *      false so the model still sees WHAT it called even once the result is
 *      gone.
 *
 * Native server-side compaction (compact_20260112) is deliberately NOT
 * enabled: its compaction blocks must be replayed verbatim on later
 * requests, and our flattened message persistence cannot round-trip them.
 */
export function contextManagementFor(provider: ContextEditingProvider, model: string, options: EditOptions, thinkingActive: boolean, hasTools: boolean): { edits: Array<Record<string, unknown>> } | null {
    if (CONTEXT_EDITING_DISABLED || options._noContextEditing || !provider.supportsContextEditing(model)) return null;
    const edits: Array<Record<string, unknown>> = [];
    if (thinkingActive && KEEP_THINKING_TURNS !== 'off') {
        edits.push({
            type: 'clear_thinking_20251015',
            keep: KEEP_THINKING_TURNS === 'all'
                ? { type: 'all' }
                : { type: 'thinking_turns', value: KEEP_THINKING_TURNS },
        });
    }
    if (hasTools && CLEAR_TOOL_USES_TRIGGER > 0) {
        const names = new Set((options.tools || []).map((t) => (t.function || t).name));
        const exclude = KEEP_TOOL_RESULTS.filter((n) => names.has(n));
        edits.push({
            type: 'clear_tool_uses_20250919',
            trigger: { type: 'input_tokens', value: CLEAR_TOOL_USES_TRIGGER },
            keep: { type: 'tool_uses', value: 5 },
            clear_at_least: { type: 'input_tokens', value: CLEAR_TOOL_USES_AT_LEAST },
            ...(exclude.length > 0 ? { exclude_tools: exclude } : {}),
        });
    }
    return edits.length > 0 ? { edits } : null;
}

/**
 * Per-request headers for beta params attached by _buildSdkParams.
 * Per-request headers REPLACE defaultHeaders with the same name, so in
 * OAuth mode the oauth beta must ride along with the context-management
 * beta (comma-separated list is the documented form).
 */
export function requestOptionsFor(params: BetaParams, oauth: boolean): { headers: Record<string, string> } | undefined {
    const betas: string[] = [];
    if (params.context_management) betas.push(CONTEXT_EDITING_BETA);
    if (params.thinking?.block_binding) betas.push(THINKING_BINDING_BETA);
    if (betas.length === 0) return undefined;
    return { headers: { 'anthropic-beta': (oauth ? ['oauth-2025-04-20', ...betas] : betas).join(',') } };
}
