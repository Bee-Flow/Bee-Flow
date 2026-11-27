/**
 * turnErrorPayload.mts: what the agent turn route sends when a turn fails.
 *
 * The stream's `error` event (core/http/sseError.mts): a reason meant for the
 * member keeps its sentence and code, anything else is the fixed wording, and
 * both carry the correlation id the failure was logged under. A turn that
 * found no provider for its model is also recorded on the organisation's
 * health page (`chat.provider_config_failed`), as a plain chat records it.
 */

import { createRequire } from 'node:module';

const nodeRequire = createRequire(import.meta.url);

type Problem = (code: string, opts: { orgId: string | null; source: string; req?: object; meta: Record<string, unknown> }) => unknown;

export interface TurnErrorDeps {
    problem: Problem;
}

function defaultDeps(): TurnErrorDeps {
    return { problem: (nodeRequire('../../services/orgHealth.js') as { problem: Problem }).problem };
}

/** The `error` event's payload for a failed agent turn; `orgId` is the organisation the turn counts under. */
export function agentTurnErrorPayload(
    error: unknown,
    { req, orgId }: { req: object; orgId: string | null },
    deps: TurnErrorDeps = defaultDeps(),
): ReturnType<typeof import('../../core/http/sseError.mts').sseErrorPayload> {
    const e = (error && typeof error === 'object' ? error : {}) as { code?: unknown; details?: { modelId?: unknown } };
    if (e.code === 'provider_unavailable') {
        const modelId = typeof e.details?.modelId === 'string' ? e.details.modelId : null;
        deps.problem('chat.provider_config_failed', { orgId, source: 'agentChat', req, meta: { modelId } });
    }
    const { sseErrorPayload } = nodeRequire('../../core/http/sseError.mts') as typeof import('../../core/http/sseError.mts');
    return sseErrorPayload(error, { tag: '[agents/chat]', req });
}
