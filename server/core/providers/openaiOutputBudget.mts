/**
 * The output cap an OpenAI or Azure request carries (`max_output_tokens` on
 * the Responses API, `max_completion_tokens` on Chat Completions).
 *
 * That cap covers the reasoning tokens as well as the visible answer, and every
 * current OpenAI model reasons; gpt-6-astra, 6.1 Sol and 6.2 Astra/Sol cannot
 * even turn it off ('none' rounds up to 'low'). A caller's `maxTokens` is
 * written as "how long may the answer be": 8 tokens for a one-word
 * classification, 50 for a summary line, the tier's 4096 for a chat answer. Sent
 * unchanged, the model spends the whole budget thinking and the response ends
 * `incomplete` with no text at all. So, like the Claude and self-hosted
 * adapters, the caller's number is read as the answer budget and reasoning
 * headroom is added on top whenever a reasoning effort is in effect.
 *
 * Two hard facts as well:
 *   - The Responses API rejects `max_output_tokens` below 16 with a 400.
 *   - The sum never goes above the model's own output ceiling (the catalog's
 *     `maxOutput`), which is also what keeps a runaway reasoning model bounded.
 *
 * Headroom only costs what the model actually generates: a model that needs
 * 600 reasoning tokens is billed for 600 whatever the cap says.
 *
 * Tunable: OPENAI_REASONING_HEADROOM_TOKENS is the headroom at 'medium' effort
 * (default 8192, OpenAI's own advice is to reserve about 25,000 tokens for
 * reasoning plus answer when starting out); the other efforts scale from it.
 * 0 turns the headroom off (only the floor of 16 remains).
 *
 * Reference: https://developers.openai.com/api/docs/guides/reasoning
 * ("reserving at least 25,000 tokens for reasoning and outputs") and the
 * Responses reference (`max_output_tokens`, minimum 16).
 */

import { envInt } from '../../utils/envNumber.mts';

/** The smallest `max_output_tokens` the Responses API accepts. */
export const OPENAI_MIN_OUTPUT_TOKENS = 16;

const DEFAULT_MEDIUM_HEADROOM = 8192;

/** Headroom per effort, as a multiple of the 'medium' headroom. */
const EFFORT_SCALE: Readonly<Record<string, number>> = Object.freeze({
    minimal: 0.25,
    low: 0.5,
    medium: 1,
    high: 2,
    xhigh: 3,
    max: 4,
});

/** Reasoning headroom for an effort; 0 for no effort, 'none', or when switched off. */
export function reasoningHeadroom(effort: string | null | undefined): number {
    if (!effort || effort === 'none') return 0;
    const medium = envInt('OPENAI_REASONING_HEADROOM_TOKENS', DEFAULT_MEDIUM_HEADROOM, { min: 0 });
    const scale = EFFORT_SCALE[effort] ?? 1;
    return Math.round(medium * scale);
}

export interface OutputCapInput {
    /** The caller's answer budget. */
    maxTokens: number;
    /** The reasoning effort the request will actually run at (after clamping and defaults), or null. */
    effort: string | null | undefined;
    /** The model's output ceiling from the catalog, or null when unknown. */
    modelMaxOutput: number | null | undefined;
}

/** The cap to send: at least 16, the answer budget plus reasoning headroom, at most the model's ceiling. */
export function outputTokenCap({ maxTokens, effort, modelMaxOutput }: OutputCapInput): number {
    const answer = Number.isFinite(maxTokens) && maxTokens > 0 ? Math.floor(maxTokens) : OPENAI_MIN_OUTPUT_TOKENS;
    let cap = Math.max(OPENAI_MIN_OUTPUT_TOKENS, answer) + reasoningHeadroom(effort);
    if (typeof modelMaxOutput === 'number' && modelMaxOutput > 0) {
        // The ceiling wins over the headroom, never over the floor or over what the caller asked for.
        cap = Math.min(cap, Math.max(modelMaxOutput, OPENAI_MIN_OUTPUT_TOKENS, answer));
    }
    return cap;
}
