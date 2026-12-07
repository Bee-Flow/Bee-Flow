/**
 * The Claude model catalog as data: per-model capabilities, request facts and
 * list prices, and the vocabularies they use. The functions that read it are
 * in ../claudeModels.js (canonical ids, the generation fallback, prices);
 * split out of that file so the data can grow without the logic around it.
 *
 * Dependency-free on purpose, like claudeModels.js.
 *
 * Catalog verified 2026-12-07 against the Anthropic model and pricing docs.
 * Prices are USD per 1M tokens.
 */

// ─── Effort ladders ──────────────────────────────────────────────────────────
// `xhigh` arrived with Opus 4.7. Opus 4.6 / Sonnet 4.6 stop at `high`/`max`,
// which is why asking them for `xhigh` has to be mapped rather than passed on.
export const EFFORT_FULL = Object.freeze(['low', 'medium', 'high', 'xhigh', 'max']);
export const EFFORT_NO_XHIGH = Object.freeze(['low', 'medium', 'high', 'max']);

// ─── Thinking modes ──────────────────────────────────────────────────────────
// How a model wants extended thinking configured. This is the single fact that
// the old `isAdaptiveOnlyReasoning` regex was trying (and failing) to express.
//
//   'adaptive' — `{type:'adaptive'}` only. Rejects `budget_tokens` with a 400.
//   'always'   — thinking cannot be turned off at all (Fable/Mythos). Same
//                request surface as 'adaptive' otherwise.
//   'budget'   — legacy 4.x: accepts `{type:'enabled', budget_tokens:N}`.
//                Adaptive is preferred but not required.
//   'none'     — the product does not drive thinking on this model.
//
// Sampling params (temperature/top_p/top_k) are no per-model fact any more:
// the SDK sends anthropic-version 2026-10-21, where they are a 400 on every
// model, so the adapter never sends them (claude/params.js).
export const THINKING_ADAPTIVE = 'adaptive' as const;
export const THINKING_ALWAYS = 'always' as const;
export const THINKING_BUDGET = 'budget' as const;
export const THINKING_NONE = 'none' as const;


export type ModelEntry = {
    name: string; cat: string; family: string; generation: number; desc?: string;
    context: number; maxOutput: number; thinking: string;
    efforts: readonly string[] | null; defaultEffort: string | null;
    thinkingOnByDefault?: boolean; disableThinkingMaxEffort?: string;
    thinkingOff?: 'omit' | 'disabled' | 'between_tools' | 'never'; preservedThinking?: boolean;
    vision: boolean; tools: boolean;
    forcedToolChoice: boolean; midConvSystem: boolean; contextEditing: boolean;
    refusalStop?: boolean; cacheMinTokens: number;
    price?: {
        input: number; cachedInput: number; output: number;
        longCtx?: { threshold: number; input: number; cachedInput: number; output: number };
    };
    released?: string; deprecated?: Record<string, string> | null;
};

/**
 * The catalog.
 *
 * Field notes:
 *   thinking          — see the THINKING_* constants above.
 *   efforts           — null means the model rejects `output_config.effort`.
 *   forcedToolChoice  — false when `tool_choice: {type:'any'|'tool'}` returns a
 *                       400. The adapter uses forced tool choice to get
 *                       structured output, so this gates that path.
 *   midConvSystem     — accepts `{role:'system'}` entries inside `messages[]`,
 *                       the cache-preserving way to inject an operator
 *                       instruction mid-conversation. Notably NOT Sonnet 5.
 *   thinkingOff       — how thinking is switched off: 'omit' (leave `thinking`
 *                       out), 'disabled' (`{type:'disabled'}`, the API thinks
 *                       when it is omitted), 'between_tools' (Sonnet 5.5:
 *                       `disabled` is a 400) or 'never' (cannot be switched
 *                       off; Opus 5.5, Fable, Mythos). Derived from `thinking`
 *                       / `thinkingOnByDefault` unless an entry sets it.
 *   preservedThinking — replayed thinking blocks are bound to the conversation
 *                       that produced them: an edited system prompt, tool list
 *                       or earlier message invalidates them (Fable/Mythos 5.1+,
 *                       Opus / Sonnet / Haiku 5.5).
 *   cacheMinTokens    — minimum cacheable prefix. Below this a cache_control
 *                       breakpoint is silently ignored. NOT monotonic across
 *                       generations: 512 on the newest, 4096 on Opus 4.6.
 *   price.cachedInput — explicit per-model cached-read rate. Stored rather than
 *                       derived, because the discount is NOT uniform: it is
 *                       0.1x input across most of the family, 0.05x on
 *                       Opus 5.5 / Sonnet 5.5 and 0.025x on Fable / Mythos
 *                       5.1 and 5.2.
 *   price.longCtx     — rates for a request whose prompt is above `threshold`
 *                       input tokens (the whole request, Haiku 5.5).
 */
export const CLAUDE_MODELS: Record<string, ModelEntry> = {
    // ── Fable / Mythos 5.2 ───────────────────────────────────────────────────
    // Same surface as 5.1 at a lower price. The history-editing check on
    // replayed thinking is enforced on every account here.
    'claude-fable-5-2': {
        name: 'Claude Fable 5.2', cat: 'Reasoning', family: 'fable', generation: 5.2,
        desc: "Anthropic's most capable model — long-horizon agentic work",
        context: 1_000_000, maxOutput: 128_000,
        thinking: THINKING_ALWAYS, efforts: EFFORT_FULL, defaultEffort: 'high',
        vision: true, tools: true,
        forcedToolChoice: false, midConvSystem: true, contextEditing: true,
        refusalStop: true, cacheMinTokens: 512, preservedThinking: true,
        price: { input: 8.0, cachedInput: 0.20, output: 40.0 },
    },
    'claude-mythos-5-2': {
        name: 'Claude Mythos 5.2', cat: 'Reasoning', family: 'mythos', generation: 5.2,
        desc: 'Limited-availability counterpart to Fable 5.2',
        context: 1_000_000, maxOutput: 128_000,
        thinking: THINKING_ALWAYS, efforts: EFFORT_FULL, defaultEffort: 'high',
        vision: true, tools: true,
        forcedToolChoice: false, midConvSystem: true, contextEditing: true,
        refusalStop: true, cacheMinTokens: 512, preservedThinking: true,
        price: { input: 8.0, cachedInput: 0.20, output: 40.0 },
    },

    // ── Opus 5.5 ─────────────────────────────────────────────────────────────
    // Thinking cannot be turned off (`disabled` is a 400 at every effort), so
    // it is an always-thinking model like Fable. Effort defaults to `medium`.
    // Forced tool choice is a 400. Cache reads are 0.05x.
    'claude-opus-5-5': {
        name: 'Claude Opus 5.5', cat: 'Reasoning', family: 'opus', generation: 5.5,
        desc: 'Current Opus — agentic coding and knowledge work, 1M context',
        context: 1_000_000, maxOutput: 128_000,
        thinking: THINKING_ALWAYS, efforts: EFFORT_FULL, defaultEffort: 'medium',
        vision: true, tools: true,
        forcedToolChoice: false, midConvSystem: true, contextEditing: true,
        refusalStop: true, cacheMinTokens: 512, preservedThinking: true,
        price: { input: 4.0, cachedInput: 0.20, output: 20.0 },
    },

    // ── Sonnet 5.5 ───────────────────────────────────────────────────────────
    // Thinking is on when `thinking` is omitted; `disabled` is a 400, the
    // off-switch is `{type:'between_tools'}` (effort `high` or below, no other
    // field). Forced tool choice is a 400. Cache reads are 0.05x.
    'claude-sonnet-5-5': {
        name: 'Claude Sonnet 5.5', cat: 'Generalist', family: 'sonnet', generation: 5.5,
        desc: 'Current Sonnet — speed and capability for everyday work, 1M context',
        context: 1_000_000, maxOutput: 128_000,
        thinking: THINKING_ADAPTIVE, efforts: EFFORT_FULL, defaultEffort: 'high',
        thinkingOff: 'between_tools',
        vision: true, tools: true,
        forcedToolChoice: false, midConvSystem: true, contextEditing: true,
        refusalStop: true, cacheMinTokens: 512, preservedThinking: true,
        price: { input: 2.0, cachedInput: 0.10, output: 10.0 },
    },

    // ── Haiku 5.5 ────────────────────────────────────────────────────────────
    // Priced by prompt length: above 100K input tokens the whole request is
    // billed at the higher rates. The product drives no thinking on Haiku, and
    // the API thinks adaptively when `thinking` is omitted, so the adapter
    // always sends the explicit off-switch (accepted at effort `high` or below).
    'claude-haiku-5-5': {
        name: 'Claude Haiku 5.5', cat: 'Generalist', family: 'haiku', generation: 5.5,
        desc: 'Current Haiku — fast, low-cost, 1M context',
        context: 1_000_000, maxOutput: 128_000,
        thinking: THINKING_NONE, efforts: null, defaultEffort: null,
        thinkingOnByDefault: true, disableThinkingMaxEffort: 'high',
        vision: true, tools: true,
        forcedToolChoice: true, midConvSystem: true, contextEditing: true,
        refusalStop: true, cacheMinTokens: 512, preservedThinking: true,
        price: {
            input: 0.10, cachedInput: 0.01, output: 0.50,
            longCtx: { threshold: 100_000, input: 0.50, cachedInput: 0.05, output: 2.50 },
        },
    },

    // ── Fable / Mythos 5.1 ───────────────────────────────────────────────────
    // Thinking is always on; explicit `{type:'disabled'}` or a budget is a 400.
    // Forced tool choice was REMOVED here — the adapter must fall back to
    // `auto` plus an instruction, or to output_config.format.
    'claude-fable-5-1': {
        name: 'Claude Fable 5.1', cat: 'Reasoning', family: 'fable', generation: 5.1,
        desc: "Anthropic's most capable model — long-horizon agentic work",
        context: 1_000_000, maxOutput: 128_000,
        thinking: THINKING_ALWAYS, efforts: EFFORT_FULL, defaultEffort: 'high',
        vision: true, tools: true,
        forcedToolChoice: false, midConvSystem: true, contextEditing: true,
        refusalStop: true, cacheMinTokens: 512, preservedThinking: true,
        price: { input: 10.0, cachedInput: 0.25, output: 50.0 },
        released: '2026-08-31',
    },
    'claude-mythos-5-1': {
        name: 'Claude Mythos 5.1', cat: 'Reasoning', family: 'mythos', generation: 5.1,
        desc: 'Project Glasswing counterpart to Fable 5.1',
        context: 1_000_000, maxOutput: 128_000,
        thinking: THINKING_ALWAYS, efforts: EFFORT_FULL, defaultEffort: 'high',
        vision: true, tools: true,
        forcedToolChoice: false, midConvSystem: true, contextEditing: true,
        refusalStop: true, cacheMinTokens: 512, preservedThinking: true,
        price: { input: 10.0, cachedInput: 0.25, output: 50.0 },
    },

    // ── Fable / Mythos 5 ─────────────────────────────────────────────────────
    // Same tier and per-token price as 5.1, but cache reads are 4x dearer and
    // forced tool choice still works.
    'claude-fable-5': {
        name: 'Claude Fable 5', cat: 'Reasoning', family: 'fable', generation: 5,
        desc: 'Previous Fable release — still served',
        context: 1_000_000, maxOutput: 128_000,
        thinking: THINKING_ALWAYS, efforts: EFFORT_FULL, defaultEffort: 'high',
        vision: true, tools: true,
        forcedToolChoice: true, midConvSystem: true, contextEditing: true,
        refusalStop: true, cacheMinTokens: 512,
        price: { input: 10.0, cachedInput: 1.0, output: 50.0 },
    },
    'claude-mythos-5': {
        name: 'Claude Mythos 5', cat: 'Reasoning', family: 'mythos', generation: 5,
        desc: 'Project Glasswing counterpart to Fable 5',
        context: 1_000_000, maxOutput: 128_000,
        thinking: THINKING_ALWAYS, efforts: EFFORT_FULL, defaultEffort: 'high',
        vision: true, tools: true,
        forcedToolChoice: true, midConvSystem: true, contextEditing: true,
        // Mythos 5 runs no safety classifiers, so `refusal` never occurs.
        refusalStop: false, cacheMinTokens: 512,
        price: { input: 10.0, cachedInput: 1.0, output: 50.0 },
    },

    // ── Opus 5 ───────────────────────────────────────────────────────────────
    // Thinking is ON by default here (unlike 4.8/4.7, where omitting `thinking`
    // meant no thinking), and `{type:'disabled'}` is only accepted at effort
    // `high` or below. Cache minimum halves to 512.
    'claude-opus-5': {
        name: 'Claude Opus 5', cat: 'Reasoning', family: 'opus', generation: 5,
        desc: 'Most capable Opus — agentic coding, 1M context',
        context: 1_000_000, maxOutput: 128_000,
        thinking: THINKING_ADAPTIVE, efforts: EFFORT_FULL, defaultEffort: 'high',
        thinkingOnByDefault: true, disableThinkingMaxEffort: 'high',
        vision: true, tools: true,
        forcedToolChoice: true, midConvSystem: true, contextEditing: true,
        refusalStop: true, cacheMinTokens: 512,
        price: { input: 5.0, cachedInput: 0.50, output: 25.0 },
        released: '2026-07-24',
    },

    // ── Opus 4.8 / 4.7 ───────────────────────────────────────────────────────
    'claude-opus-4-8': {
        name: 'Claude Opus 4.8', cat: 'Reasoning', family: 'opus', generation: 4.8,
        desc: 'Adaptive thinking, agentic coding, 1M context',
        context: 1_000_000, maxOutput: 128_000,
        thinking: THINKING_ADAPTIVE, efforts: EFFORT_FULL, defaultEffort: 'high',
        vision: true, tools: true,
        forcedToolChoice: true, midConvSystem: true, contextEditing: true,
        cacheMinTokens: 1024,
        price: { input: 5.0, cachedInput: 0.50, output: 25.0 },
    },
    'claude-opus-4-7': {
        name: 'Claude Opus 4.7', cat: 'Reasoning', family: 'opus', generation: 4.7,
        desc: 'Adaptive thinking, agentic coding, 1M context',
        context: 1_000_000, maxOutput: 128_000,
        thinking: THINKING_ADAPTIVE, efforts: EFFORT_FULL, defaultEffort: 'high',
        vision: true, tools: true,
        forcedToolChoice: true, midConvSystem: false, contextEditing: true,
        cacheMinTokens: 2048,
        price: { input: 5.0, cachedInput: 0.50, output: 25.0 },
    },

    // ── Opus 4.6 ─────────────────────────────────────────────────────────────
    // The last Opus that still accepts `budget_tokens`, and
    // the last without `xhigh`. Cache minimum is 4096 — eight times Opus 5's.
    'claude-opus-4-6': {
        name: 'Claude Opus 4.6', cat: 'Reasoning', family: 'opus', generation: 4.6,
        desc: 'Powerful reasoning with adaptive thinking',
        context: 1_000_000, maxOutput: 128_000,
        thinking: THINKING_BUDGET, efforts: EFFORT_NO_XHIGH, defaultEffort: 'medium',
        vision: true, tools: true,
        forcedToolChoice: true, midConvSystem: false, contextEditing: true,
        cacheMinTokens: 4096,
        price: { input: 5.0, cachedInput: 0.50, output: 25.0 },
    },

    // ── Sonnet 5 / 4.6 ───────────────────────────────────────────────────────
    // Sonnet 5 is adaptive-only but does NOT take mid-conversation system
    // messages — the one place where it diverges from the Opus 5 surface.
    'claude-sonnet-5': {
        name: 'Claude Sonnet 5', cat: 'Generalist', family: 'sonnet', generation: 5,
        desc: 'Balanced speed and intelligence, 1M context',
        context: 1_000_000, maxOutput: 128_000,
        thinking: THINKING_ADAPTIVE, efforts: EFFORT_FULL, defaultEffort: 'medium',
        vision: true, tools: true,
        forcedToolChoice: true, midConvSystem: false, contextEditing: true,
        cacheMinTokens: 1024,
        price: { input: 2.0, cachedInput: 0.20, output: 10.0 },
    },
    'claude-sonnet-4-6': {
        name: 'Claude Sonnet 4.6', cat: 'Generalist', family: 'sonnet', generation: 4.6,
        desc: 'Balanced speed and intelligence, 1M context',
        context: 1_000_000, maxOutput: 128_000,
        thinking: THINKING_BUDGET, efforts: EFFORT_NO_XHIGH, defaultEffort: 'medium',
        vision: true, tools: true,
        forcedToolChoice: true, midConvSystem: false, contextEditing: true,
        cacheMinTokens: 1024,
        price: { input: 3.0, cachedInput: 0.30, output: 15.0 },
    },

    // ── Haiku 4.5 ────────────────────────────────────────────────────────────
    // NOTE: Anthropic does support extended thinking on Haiku 4.5 via
    // `budget_tokens`, but NOT adaptive thinking and NOT `effort`. This product
    // has always treated it as a non-reasoning model (the adapter's
    // supportsReasoning returned false for it), and that behaviour is preserved
    // here deliberately rather than changed as a side effect of the refactor.
    'claude-haiku-4-5': {
        name: 'Claude Haiku 4.5', cat: 'Generalist', family: 'haiku', generation: 4.5,
        desc: 'Fastest Claude with near-frontier intelligence',
        context: 200_000, maxOutput: 64_000,
        thinking: THINKING_NONE, efforts: null, defaultEffort: null,
        vision: true, tools: true,
        forcedToolChoice: true, midConvSystem: false, contextEditing: true,
        cacheMinTokens: 4096,
        price: { input: 1.0, cachedInput: 0.10, output: 5.0 },
    },
};
