/**
 * turnProvider.mts: the provider an agent turn runs on, or a reason the member can act on.
 *
 * When no configured provider serves the turn's model, the agent turn answers
 * what a plain chat answers (routes/ai/directChat/turnSetup.js): the
 * `provider_unavailable` 400 with a sentence that says who can fix it. The
 * turn route passes that message on in the stream's `error` event with its
 * correlation id and records the problem on the organisation's health page
 * (usecases/agents/turnErrorPayload.mts).
 */

import { createRequire } from 'node:module';

const nodeRequire = createRequire(import.meta.url);

/** The member's sentence, the same as in a plain chat. */
export const PROVIDER_UNAVAILABLE_TEXT = 'No AI provider is available for this model. Ask an administrator to check the model configuration.';

/** `getProviderForModel` comes from the caller's own import (aiAgent), so its tests can stub it. */
export interface TurnProviderDeps<C> {
    getProviderForModel: (modelId: string) => Promise<C>;
}

/** The provider config for `modelId`; throws the `provider_unavailable` HttpError (details: the model) when none serves it. */
export async function resolveTurnProvider<C>(modelId: string, deps: TurnProviderDeps<C>): Promise<C> {
    try {
        return await deps.getProviderForModel(modelId);
    } catch (providerErr) {
        const log = nodeRequire('../../../telemetry/log.js') as { error: (...a: unknown[]) => void };
        log.error(`[AgentRuntime] Provider resolution failed for model "${modelId}":`, (providerErr as Error)?.message);
        const { HttpError } = nodeRequire('../../http/errors.js') as { HttpError: new (status: number, code: string, message: string, details?: unknown) => Error };
        throw new HttpError(400, 'provider_unavailable', PROVIDER_UNAVAILABLE_TEXT, { modelId });
    }
}
