/**
 * Stage principals are local execution identities. They never have a user
 * row, password, login session, group membership or personal credentials.
 * Only a server-created stage can supply the id. Prefix recognition alone
 * never authorises a run.
 */
export interface StageRights {
    enabled: boolean;
    allowHttp: boolean;
    allowWebhooks: boolean;
    connectionIds: string[];
}

const PREFIX = 'stage-principal:';

export function principalFor(projectId: string): string {
    return PREFIX + projectId;
}

export function isStagePrincipal(id: unknown): boolean {
    return typeof id === 'string' && id.startsWith(PREFIX);
}

export function rightsOf(value: unknown): StageRights | null {
    if (!value || typeof value !== 'object') return null;
    const r = value as Partial<StageRights>;
    if (typeof r.enabled !== 'boolean' || typeof r.allowHttp !== 'boolean' || typeof r.allowWebhooks !== 'boolean') return null;
    const ids = r.connectionIds;
    if (!Array.isArray(ids) || ids.length > 50 || (!r.allowHttp && ids.length)) return null;
    if (ids.some(id => typeof id !== 'string' || !id || id.length > 128)) return null;
    return { enabled: r.enabled, allowHttp: r.allowHttp, allowWebhooks: r.allowWebhooks, connectionIds: [...new Set(ids)] };
}

export function isBoundPrincipal(stage: { projectId?: string; runAsUserId?: string | null; identityPolicy?: unknown } | null): boolean {
    return !!stage?.projectId && stage.runAsUserId === principalFor(stage.projectId) && !!rightsOf(stage.identityPolicy);
}
