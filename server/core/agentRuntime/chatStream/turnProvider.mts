/**
 * turnProvider.mts: the provider an agent turn runs on, or a reason the member can act on.
 *
 * When no configured provider serves the turn's model, the agent turn answers
 * what a plain chat answers (routes/ai/directChat/turnSetup.js): the
 * `provider_unavailable` 400 with a sentence that says who can fix it, and the
 * organisation's health page records `chat.provider_config_failed`. The turn
 * route passes that message on in the stream's `error` event with its
 * correlation id (core/http/sseError.mts).
 */

import { createRequire } from 'node:module';

const nodeRequire = createRequire(import.meta.url);

/** The member's sentence, the same as in a plain chat. */
export const PROVIDER_UNAVAILABLE_TEXT = 'No AI provider is available for this model. Ask an administrator to check the model configuration.';

type Problem = (code: string, opts: { orgId: string | null; source: string; meta: Record<string, unknown> }) => unknown;

/** Both from the caller's own imports (aiAgent.getProviderForModel, services/orgHealth.problem), so its tests can stub them. */
export interface TurnProviderDeps<C> {
    getProviderForModel: (modelId: string) => Promise<C>;
    problem: Problem;
}

/** The provider config for `modelId`; throws the `provider_unavailable` HttpError when none serves it. */
export async function resolveTurnProvider<C>(
    { modelId, orgId }: { modelId: string; orgId: string | null },
    deps: TurnProviderDeps<C>,
): Promise<C> {
    try {
        return await deps.getProviderForModel(modelId);
    } catch (providerErr) {
        const log = nodeRequire('../../../telemetry/log.js') as { error: (...a: unknown[]) => void };
        log.error(`[AgentRuntime] Provider resolution failed for model "${modelId}":`, (providerErr as Error)?.message);
        deps.problem('chat.provider_config_failed', {
            orgId, source: 'agentChat',
            meta: { modelId, error: providerErr },
        });
        const { HttpError } = nodeRequire('../../http/errors.js') as { HttpError: new (status: number, code: string, message: string) => Error };
        throw new HttpError(400, 'provider_unavailable', PROVIDER_UNAVAILABLE_TEXT);
    }
}
