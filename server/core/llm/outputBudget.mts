/**
 * outputBudget.mts: how many output tokens a call may ask a model for.
 *
 * One answer for every caller (chat rounds, builders, automation steps, one-shot
 * utility calls), so a cap set in the admin screen means the same everywhere:
 *
 *   - modelMaxOutput(id)  the model's own output ceiling, from the provider
 *                         catalogs (Claude, OpenAI, Scaleway, IONOS) and the
 *                         Gemini families; null when no catalog knows it.
 *   - resolveMaxOutputTokens(id, requested)
 *                         `requested` clamped to that ceiling. 0 or empty means
 *                         "the model's maximum" (MODEL_MAX_OUTPUT). A model no
 *                         catalog knows gets the requested value as is, except
 *                         when the number is a built-in default or "maximum":
 *                         then LLM_UNKNOWN_MODEL_MAX_OUTPUT bounds it, so a
 *                         default never asks an unknown model for more than an
 *                         older default already did.
 *   - outputBudget(id, requested, { floor })
 *                         the same, raised to at least `floor` first (still
 *                         within the model's ceiling): for calls whose answer is
 *                         a whole document or JSON that a cut-off breaks.
 *
 * A value above the model's ceiling is a provider 400 on most APIs, while a
 * high ceiling itself costs nothing: max_tokens is a limit, the model stops
 * when it is done and only generated tokens are billed.
 */

import { createRequire } from 'node:module';

const nodeRequire = createRequire(import.meta.url);

const { envInt } = nodeRequire('../../utils/envNumber.mts') as typeof import('../../utils/envNumber.mts');

interface CatalogEntry { maxOutput?: number | null }
interface ClaudeDescription { known: boolean; generation: number; maxOutput: number | null }

/** The stored tier value that means "the model's maximum". */
export const MODEL_MAX_OUTPUT = 0;

/**
 * The ceiling for a model no catalog knows, when the request is "maximum" or a
 * built-in default. 64000 is the highest default the tiers ever sent, so no
 * unknown model is asked for more than before.
 */
export function unknownModelMaxOutput(): number {
    return envInt('LLM_UNKNOWN_MODEL_MAX_OUTPUT', 64000, { min: 1024 });
}

function positive(n: unknown): number | null {
    const v = Number(n);
    return Number.isFinite(v) && v > 0 ? Math.floor(v) : null;
}

/** Gemini output ceilings by family: 1.x and 2.0 stop at 8192, 2.5 and later at 65536. */
function geminiMaxOutput(id: string): number | null {
    const m = /(?:^|\/)gemini-(\d+)(?:\.(\d+))?/.exec(id);
    if (!m) return null;
    const major = Number(m[1]);
    const minor = m[2] === undefined ? 0 : Number(m[2]);
    if (major < 2 || (major === 2 && minor === 0)) return 8192;
    return 65536;
}

/**
 * The model's own output ceiling in tokens, or null when no catalog knows it.
 * Never throws: a catalog that fails to load answers "unknown".
 */
export function modelMaxOutput(modelId: string | null | undefined): number | null {
    if (!modelId || typeof modelId !== 'string') return null;
    try {
        // An Azure deployment name stands for the model it serves.
        const azure = nodeRequire('../providers/azureDeployments') as { azureModelFor(id: string): string };
        const id = azure.azureModelFor(modelId.trim());
        const scaleway = nodeRequire('../providers/scalewayModels') as { getScalewayModel(id: string): CatalogEntry | null };
        const fromScaleway = positive(scaleway.getScalewayModel(id)?.maxOutput);
        if (fromScaleway) return fromScaleway;
        const ionos = nodeRequire('../providers/ionosModels') as { getIonosModel(id: string): CatalogEntry | null };
        const fromIonos = positive(ionos.getIonosModel(id)?.maxOutput);
        if (fromIonos) return fromIonos;

        const claude = nodeRequire('../providers/claudeModels') as {
            isClaudeModelId(id: string): boolean; describeClaudeModel(id: string): ClaudeDescription;
        };
        if (claude.isClaudeModelId(id)) {
            const d = claude.describeClaudeModel(id);
            // An id that does not even parse as a Claude version has no real guess behind it.
            return (d.known || d.generation > 0) ? positive(d.maxOutput) : null;
        }

        const openai = nodeRequire('../providers/openaiModels') as {
            normalizeOpenAIModelId(id: string): string; getOpenAIModel(id: string): CatalogEntry | null;
            describeOpenAIModel(id: string): CatalogEntry;
        };
        if (openai.getOpenAIModel(id)) return positive(openai.getOpenAIModel(id)?.maxOutput);
        // The generation guess only for ids that are OpenAI's own scheme.
        if (/^(gpt-\d|o\d)/.test(openai.normalizeOpenAIModelId(id))) return positive(openai.describeOpenAIModel(id).maxOutput);

        return geminiMaxOutput(id.toLowerCase());
    } catch {
        return null;
    }
}

export interface ResolveOptions {
    /** The number is a built-in default rather than an admin's choice. */
    fromDefault?: boolean;
}

/**
 * The output-token cap to send: `requested` clamped to the model's ceiling, and
 * 0 / empty read as "the model's maximum".
 */
export function resolveMaxOutputTokens(modelId: string | null | undefined, requested: unknown, { fromDefault = false }: ResolveOptions = {}): number {
    const cap = modelMaxOutput(modelId);
    const asked = positive(requested);
    if (!asked) return cap ?? unknownModelMaxOutput();
    if (cap) return Math.min(asked, cap);
    return fromDefault ? Math.min(asked, unknownModelMaxOutput()) : asked;
}

/** A tier cap as stored: a whole number of 0 (the model maximum) or more, else `fallback`. */
export function storedTierMaxTokens<T>(value: unknown, fallback: T): number | T {
    return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : fallback;
}

/**
 * The cap of a call on a tier read from the stored tier map (which carries no
 * defaults): the stored value, else the tier's built-in default (`defaults`,
 * TIER_DEFAULTS), else the fast tier's, held to the model's ceiling.
 */
export function tierMaxTokensFor(modelId: string | null | undefined, stored: unknown, tierName: string, defaults: Record<string, { maxTokens?: number } | undefined> | undefined): number {
    const value = storedTierMaxTokens(stored, null);
    const fallback = defaults?.[tierName]?.maxTokens ?? defaults?.fast?.maxTokens ?? 16384;
    return resolveMaxOutputTokens(modelId, value ?? fallback, { fromDefault: value === null });
}

export interface BudgetOptions extends ResolveOptions {
    /** The least this call needs (a whole document, a JSON answer); still bounded by the model's ceiling. */
    floor?: number;
}

/** resolveMaxOutputTokens, raised to at least `floor` first. */
export function outputBudget(modelId: string | null | undefined, requested: unknown, { floor = 0, fromDefault = false }: BudgetOptions = {}): number {
    const asked = positive(requested);
    const raised = asked === null ? null : Math.max(asked, positive(floor) ?? 0);
    return resolveMaxOutputTokens(modelId, raised, { fromDefault });
}

/**
 * The least a builder round (App Studio, Automations, CMS) asks for: a round
 * carries whole tool calls (a screen, a set of steps), and below this their
 * JSON arguments were cut off.
 */
export const BUILDER_ROUND_MIN_TOKENS = 8192;

/**
 * A builder round's first cap: the builder tier's cap, at least
 * BUILDER_ROUND_MIN_TOKENS, within the model's ceiling. A self-hosted runtime
 * starts at the minimum: its prompt and its output share one context window,
 * and a builder prompt is large. A cut-off round raises it (raiseAfterTruncation).
 */
export function builderRoundBudget(modelId: string | null | undefined, tierMaxTokens: unknown, { local = false }: { local?: boolean } = {}): number {
    if (local) return resolveMaxOutputTokens(modelId, BUILDER_ROUND_MIN_TOKENS);
    const asked = positive(tierMaxTokens) ?? (tierMaxTokens === MODEL_MAX_OUTPUT ? MODEL_MAX_OUTPUT : BUILDER_ROUND_MIN_TOKENS);
    return outputBudget(modelId, asked, { floor: BUILDER_ROUND_MIN_TOKENS });
}

/** How often one builder turn re-runs a cut-off round with a raised cap before it falls back to the "answer directly" note. */
export const BUILDER_TRUNCATION_RAISES = 1;

/** A builder loop's cap state: the cap its rounds send and the raises spent. */
export interface RoundCapState { roundMaxTokens: number; truncationRaises: number }

/**
 * After a round stopped at its cap: raise the cap for the re-run when there is
 * room and a raise left. True when it did; the caller then re-runs the round
 * as it was (no note), since the model only needed more room.
 */
export function raiseAfterTruncation(state: RoundCapState, modelId: string | null | undefined): boolean {
    if (state.truncationRaises >= BUILDER_TRUNCATION_RAISES) return false;
    const next = raisedOutputBudget(modelId, state.roundMaxTokens);
    if (next <= state.roundMaxTokens) return false;
    state.roundMaxTokens = next;
    state.truncationRaises += 1;
    return true;
}

/**
 * The next cap after a reply was cut off at `current`: twice as much, within
 * the model's ceiling. Equal to `current` when there is no more room.
 */
export function raisedOutputBudget(modelId: string | null | undefined, current: number): number {
    const cap = modelMaxOutput(modelId) ?? unknownModelMaxOutput();
    const now = positive(current) ?? 0;
    return Math.max(now, Math.min(now * 2, cap));
}
