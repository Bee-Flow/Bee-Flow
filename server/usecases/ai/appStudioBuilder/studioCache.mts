/**
 * Cache routing is a hint to the provider. Permissions, conversation state
 * and draft selection always come from the server. In particular a session
 * label supplied by the editor must never become an external identifier.
 */
import { createHmac, randomBytes } from 'node:crypto';
import type { AgentKind } from './team/teamPlan.mts';

export type StudioTask = AgentKind | 'assistant' | 'brief' | 'data-view';
export type ScopeDraft = {
    appId?: string | null;
    orgId?: string | null;
    builderSessionId?: string | null;
    buildRole?: string | null;
};

const fallback = randomBytes(32);

type CallScope = {
    draftWrap: ScopeDraft;
    userId: string;
    modelId: string;
    cfg: { providerType?: string };
    agentKind?: StudioTask;
    dataView?: unknown;
};

/** One server-scoped key per app conversation and specialist role. The
 * assignment and each changing request are kept out of the cached prefix.
 * Use the builder-session namespace already accepted by Mistral. */
export function studioCacheHints({ draftWrap: draft, userId, modelId, cfg, agentKind, dataView }: CallScope) {
    const task = agentKind ?? (dataView ? 'data-view' : 'assistant');
    const material = JSON.stringify([
        draft.orgId ?? null, userId, draft.buildRole ?? 'owner', draft.appId ?? null,
        draft.builderSessionId ?? null, task, cfg.providerType ?? null, modelId,
    ]);
    const secret = process.env.SESSION_SECRET || fallback;
    const digest = createHmac('sha256', secret).update('beeflow:studio:cache:v1\0').update(material).digest('hex');
    const promptCacheKey = 'bs_' + digest.slice(0, 48);
    return {
        promptCacheKey,
        // A hosted endpoint receives only supported cache hints via its adapter.
        // vLLM salts its own prefix cache using this tenant-scoped opaque value.
        ...(cfg.providerType === 'vllm' ? { orgId: draft.orgId ?? null, studioCacheScope: promptCacheKey } : {}),
        ...((cfg.providerType === 'openai' || cfg.providerType === 'azure')
            ? { studioCachePrefix: task !== 'brief' } : {}),
    };
}
