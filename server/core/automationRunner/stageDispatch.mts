import { createRequire } from 'node:module';
import { isStagePrincipal, type StageRights } from '../../shared/stagePrincipal.mts';
import type { OwnerRef } from './ownerGate.mts';

const nodeRequire = createRequire(import.meta.url);
type Context = {
    userId?: string;
    stageDispatch?: ReturnType<typeof stageDispatchFor>;
};
type Action = 'http_request' | 'http_callback' | 'webhook_response' | 'callback' | 'timer';
interface Checks {
    grantFor: (automation: OwnerRef) => Promise<StageRights | null>;
    connectionAvailable: (orgId: string, id: string) => Promise<boolean>;
}
const liveChecks: Checks = {
    grantFor: automation => nodeRequire('../../stores/solutionStageStore.js').principalGrantFor(automation),
    connectionAvailable: async (orgId, id) => {
        const connections = await nodeRequire('../../stores/solutionStageStore.js').principalConnections(orgId);
        return connections.some((c: { id: string }) => c.id === id);
    },
};

// Capture the deployed part, never its permissions. A flow can pause for a
// long time, retry a request, or turn the page after an admin removed access.
export function stageDispatchFor(automation: OwnerRef, checks = liveChecks) {
    if (!isStagePrincipal(automation.userId)) return undefined;
    return async (kind: Action, connectionId?: string | null) => {
        if (!automation.organizationId || !automation.projectId || !automation.id) return false;
        const rights = await checks.grantFor(automation);
        if (!rights?.enabled) return false;
        if (kind === 'timer') return true;
        if (kind === 'webhook_response' || kind === 'callback') return rights.allowWebhooks;
        if (kind === 'http_callback' && !rights.allowWebhooks) return false;
        if (!rights.allowHttp) return false;
        return !connectionId || (rights.connectionIds.includes(connectionId) &&
            await checks.connectionAvailable(automation.organizationId, connectionId));
    };
}

export async function assertStageDispatch(ctx: Context, kind: Action, connectionId?: string | null) {
    if (!isStagePrincipal(ctx.userId)) return;
    if (await ctx.stageDispatch?.(kind, connectionId)) return;
    throw Object.assign(new Error('The stage no longer allows this action. Review its execution permissions.'), {
        errorClass: 'stage_identity_scope', retryable: false,
    });
}
