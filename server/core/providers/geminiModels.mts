/**
 * Gemini model catalogue: the request-shaping facts the Google adapter
 * (./google.js, inherited by Vertex) and the model resolver need per model
 * family, in one place instead of regexes spread over three files.
 *
 * What it answers, per model id:
 *   - thinking: `level` (Gemini 3 and 4: `thinkingLevel`, with the levels the
 *     model accepts and its own default), `budget` (Gemini 2.5:
 *     `thinkingBudget`, with its range) or `none`. Sending a level a model does
 *     not list is a 400, so the adapter maps a request onto the nearest listed
 *     one (nearestGeminiLevel) instead of forwarding it.
 *   - maxOutputTokens: the model's output ceiling. On Gemini the output limit
 *     INCLUDES thought tokens, so the adapter adds thinking headroom on top of
 *     the caller's answer budget, capped here.
 *   - implicitCacheMinTokens: the prompt size below which Gemini's automatic
 *     prefix cache never applies.
 *   - thoughtSignaturesRequired: Gemini 3 and 4 reject a function call in the
 *     current turn that does not carry its thought signature.
 *   - defaultTemperatureOnly: Google strongly advises keeping temperature at
 *     its default (1.0) on Gemini 3 and newer; lower values can loop or
 *     degrade reasoning.
 *   - image: an image-generation model.
 *
 * Sources (checked 2026-12-07):
 *   https://aistudio.google.com/docs/thinking (levels and defaults per model,
 *     2.5 Flash-Lite budget range 512–24576, "Gemini 2.5 series models don't
 *     support thinkingLevel", output limit includes thought tokens)
 *   https://aistudio.google.com/docs/caching (4,096-token minimum on Gemini 3
 *     and 4, 2,048 on 2.5; Gemini 4 has implicit caching only)
 *   https://aistudio.google.com/docs/thought-signatures
 *   https://docs.cloud.google.com/vertex-ai/generative-ai/docs/start/gemini-3-prompting-guide
 *
 * An id this table does not know (a future minor release) falls into its
 * family's row, and the family rows list only levels every known member of the
 * family accepts, so an unknown model gets a level it takes rather than a 400.
 */

export type GeminiLevel = 'minimal' | 'low' | 'medium' | 'high' | 'xhigh';

export type GeminiThinking =
    | { kind: 'level'; levels: readonly GeminiLevel[]; defaultLevel: GeminiLevel }
    | { kind: 'budget'; min: number; max: number; canDisable: boolean }
    | { kind: 'none' };

export type GeminiModel = {
    id: string;
    generation: number;
    thinking: GeminiThinking;
    maxOutputTokens: number;
    implicitCacheMinTokens: number;
    thoughtSignaturesRequired: boolean;
    defaultTemperatureOnly: boolean;
    image: boolean;
};

export const LEVEL_ORDER: readonly GeminiLevel[] = Object.freeze(['minimal', 'low', 'medium', 'high', 'xhigh']);

const L_MLMH: readonly GeminiLevel[] = Object.freeze(['minimal', 'low', 'medium', 'high']);
const L_LMH: readonly GeminiLevel[] = Object.freeze(['low', 'medium', 'high']);
const L_LMHX: readonly GeminiLevel[] = Object.freeze(['low', 'medium', 'high', 'xhigh']);

const level = (levels: readonly GeminiLevel[], defaultLevel: GeminiLevel): GeminiThinking => ({ kind: 'level', levels, defaultLevel });
const NONE: GeminiThinking = Object.freeze({ kind: 'none' });

type Row = { match: RegExp; generation: number; thinking: GeminiThinking; maxOutputTokens?: number; image?: boolean };

/** First match wins: the specific ids before their family rows. */
const ROWS: readonly Row[] = [
    // ── Gemini 4 ──────────────────────────────────────────────
    { match: /^gemini-4-(neon|hydrogen)\b/, generation: 4, thinking: level(L_LMHX, 'high') },
    { match: /^gemini-4-(carbon|argon)\b/, generation: 4, thinking: level(L_LMH, 'medium') },
    { match: /^gemini-4\b/, generation: 4, thinking: level(L_LMH, 'medium') },
    // ── Gemini 3.x image models ───────────────────────────────
    { match: /^gemini-3(\.\d+)?-flash-lite-image/, generation: 3, thinking: level(['minimal', 'high'], 'minimal'), maxOutputTokens: 32768, image: true },
    { match: /^gemini-3(\.\d+)?-flash-image/, generation: 3, thinking: level(['minimal', 'high'], 'minimal'), maxOutputTokens: 32768, image: true },
    { match: /^gemini-3(\.\d+)?-pro-image/, generation: 3, thinking: NONE, maxOutputTokens: 32768, image: true },
    { match: /^gemini-nano-banana/, generation: 3, thinking: level(['minimal', 'high'], 'minimal'), maxOutputTokens: 32768, image: true },
    // ── Gemini 3.x text models ────────────────────────────────
    { match: /^gemini-3(\.\d+)?-flash-lite/, generation: 3, thinking: level(L_MLMH, 'minimal') },
    { match: /^gemini-3\.8-flash/, generation: 3, thinking: level(L_LMH, 'medium') },
    { match: /^gemini-3\.6-flash/, generation: 3, thinking: level(L_MLMH, 'medium') },
    { match: /^gemini-3\.5-flash/, generation: 3, thinking: level(L_MLMH, 'medium') },
    { match: /^gemini-3-flash/, generation: 3, thinking: level(L_MLMH, 'high') },
    { match: /^gemini-3(\.\d+)?-flash/, generation: 3, thinking: level(L_LMH, 'medium') },
    { match: /^gemini-3-pro/, generation: 3, thinking: level(['low', 'high'], 'high') },
    { match: /^gemini-3(\.\d+)?-pro/, generation: 3, thinking: level(L_LMH, 'high') },
    { match: /^gemini-3\b/, generation: 3, thinking: level(L_LMH, 'medium') },
    // ── Gemini 2.5 ────────────────────────────────────────────
    { match: /^gemini-2\.5-flash(-preview)?-image/, generation: 2.5, thinking: NONE, maxOutputTokens: 32768, image: true },
    { match: /^gemini-2\.5-flash-lite/, generation: 2.5, thinking: { kind: 'budget', min: 512, max: 24576, canDisable: true } },
    { match: /^gemini-2\.5-flash/, generation: 2.5, thinking: { kind: 'budget', min: 1, max: 24576, canDisable: true } },
    { match: /^gemini-2\.5-pro/, generation: 2.5, thinking: { kind: 'budget', min: 128, max: 32768, canDisable: false } },
    // ── Older Gemini: no thinking control ─────────────────────
    { match: /^gemini-2\.0/, generation: 2, thinking: NONE, maxOutputTokens: 8192 },
    { match: /^gemini-1\./, generation: 1, thinking: NONE, maxOutputTokens: 8192 },
];

const UNKNOWN_ROW: Row = { match: /$^/, generation: 0, thinking: NONE, maxOutputTokens: 8192 };

/** `models/gemini-x`, `publishers/google/models/gemini-x` and case are not part of the model's identity. */
export function normalizeGeminiId(modelId: unknown): string {
    const s = String(modelId || '').trim().toLowerCase();
    const slash = s.lastIndexOf('/');
    return slash >= 0 ? s.slice(slash + 1) : s;
}

export function describeGeminiModel(modelId: unknown): GeminiModel {
    const id = normalizeGeminiId(modelId);
    const row = ROWS.find((r) => r.match.test(id)) || UNKNOWN_ROW;
    const modern = row.generation >= 3;
    return {
        id,
        generation: row.generation,
        thinking: row.thinking,
        maxOutputTokens: row.maxOutputTokens ?? 65536,
        implicitCacheMinTokens: modern ? 4096 : 2048,
        thoughtSignaturesRequired: modern,
        defaultTemperatureOnly: modern,
        image: !!row.image || /image-preview|-image\b/.test(id),
    };
}

/** True for a Gemini id (any generation), by name. */
export function isGeminiModelId(modelId: unknown): boolean {
    return /^gemini-/.test(normalizeGeminiId(modelId));
}

/** Does the model take a thinking setting (and stream thoughts when asked)? */
export function geminiSupportsThinking(modelId: unknown): boolean {
    return describeGeminiModel(modelId).thinking.kind !== 'none';
}

/**
 * The listed level nearest to `wanted`; a tie goes to the higher level (the
 * caller asked for at least that much reasoning). An unknown word counts as
 * 'medium'. Null for a model without levels.
 */
export function nearestGeminiLevel(modelId: unknown, wanted: string): GeminiLevel | null {
    const t = describeGeminiModel(modelId).thinking;
    if (t.kind !== 'level') return null;
    if ((t.levels as readonly string[]).includes(wanted)) return wanted as GeminiLevel;
    const rank = LEVEL_ORDER.indexOf(wanted as GeminiLevel);
    const target = rank >= 0 ? rank : LEVEL_ORDER.indexOf('medium');
    let best: GeminiLevel = t.levels[0];
    let bestDist = Infinity;
    for (const l of t.levels) {
        const d = Math.abs(LEVEL_ORDER.indexOf(l) - target);
        if (d < bestDist || (d === bestDist && LEVEL_ORDER.indexOf(l) > LEVEL_ORDER.indexOf(best))) { best = l; bestDist = d; }
    }
    return best;
}

/** A thinkingBudget clamped into the model's range; 0 stays 0 only where thinking can be switched off. */
export function clampGeminiBudget(modelId: unknown, budget: number): number | null {
    const t = describeGeminiModel(modelId).thinking;
    if (t.kind !== 'budget') return null;
    if (budget <= 0) return t.canDisable ? 0 : t.min;
    return Math.min(t.max, Math.max(t.min, Math.round(budget)));
}

/**
 * Tier config (core/llm/modelResolver getTierConfig): on Gemini 3 and newer
 * the tier-default temperatures (0.2–0.7) are dropped, because Google strongly
 * advises keeping the model default (1.0); lower values can loop or reason
 * worse. A temperature the admin set on the tier (`userConfig`) stays.
 */
export function dropGeminiTierTemperature(merged: Record<string, unknown>, userConfig: Record<string, unknown> | null | undefined): void {
    if (!isGeminiModelId(merged.modelId)) return;
    if (Object.prototype.hasOwnProperty.call(userConfig || {}, 'temperature')) return;
    if (describeGeminiModel(merged.modelId).defaultTemperatureOnly) delete merged.temperature;
}

/**
 * The cheapest effort that still reasons, for the speed tiers: 'minimal'
 * where the model lists it (3.x Flash and Flash-Lite), otherwise 'low'. The
 * generic 'medium' gave the fast tier a 4096-token thinking budget on 2.5,
 * the whole of its output allowance. Null for a model without a thinking
 * setting.
 */
export function cheapestGeminiEffort(modelId: unknown): GeminiLevel | null {
    const t = describeGeminiModel(modelId).thinking;
    if (t.kind === 'none') return null;
    if (t.kind === 'level') return t.levels[0];
    return 'low';
}
