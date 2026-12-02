/**
 * The AI is not available, and waiting will not change that: no configured provider serves the model, the
 * workspace has no model for the tier, or the provider refuses the key (401). Cowork says so in plain words, with whom to
 * ask, instead of "please try again", and offers no fallback that would fail the same way (the conversation stream,
 * routes/coworkConversationStream.js; the steps' set-up, routes/coworkPlannerRoutes.js and ./taskSetup.mts).
 * A run that failed for it says the same (./runWords.mts), whether the run or a step of it hit it.
 * Anything else (a provider that is briefly overloaded, a network hiccup) stays a passing failure.
 */

import { createRequire } from 'node:module';

const nodeRequire = createRequire(import.meta.url);
const { HttpError } = nodeRequire('../http/errors.js') as { HttpError: new (...a: unknown[]) => Error };

export const AI_UNAVAILABLE_TEXT = 'The AI is not available right now, so Bee cannot do this. Ask your administrator to check the AI set-up.';

/** The messages of the model and provider resolution (core/llm/modelCache.js, core/cowork/coworkCompose.js, core/aiTaskRunner.js, core/automationRunner/execAi.js). */
const UNAVAILABLE_MESSAGES = ['not found in any configured provider', 'no model for tier', 'Could not resolve model for tier', 'adapter has no chat()'];

/** An error's text says that the AI is not available: what a run kept of it (a step's, or its own). */
export const saysAiUnavailable = (text: string): boolean => UNAVAILABLE_MESSAGES.some((part) => text.includes(part));

export function isAiUnavailable(err: unknown): boolean {
    if (!err || typeof err !== 'object' || err instanceof HttpError) return false;
    const e = err as { status?: unknown; statusCode?: unknown; message?: unknown };
    const status = e.status ?? e.statusCode;
    // The provider refused the key. (A 403 is left alone: it is also how a refusal of our own reads.)
    if (status === 401) return true;
    return typeof e.message === 'string' && saysAiUnavailable(e.message);
}
