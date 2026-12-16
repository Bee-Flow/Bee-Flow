/** Login advertises the connector features without loading chat schemas. */
import { createRequire } from 'node:module';

const nodeRequire = createRequire(import.meta.url);
type Connector = { orgId: string; ncUid: string };

export function connectorOf(req: unknown): Connector | null {
    if (!oneSpaceAvailable(req)) return null;
    return (req as { connectorAuth: Connector }).connectorAuth;
}

/** Set only by establishConnectorSession after verifying the connector JWT. */
export function oneSpaceAvailable(req: unknown): boolean {
    const session = (req as { connectorAuth?: { orgId?: unknown; ncUid?: unknown } })?.connectorAuth;
    return typeof session?.orgId === 'string' && !!session.orgId && typeof session.ncUid === 'string' && !!session.ncUid;
}

// Standalone installations work offline. In a cluster, live operations
// require a shared receipt channel. Never silently fall back to local tickets.
export function actionMode(): 'single' | 'shared' | 'read-only' {
    const mode = process.env.ONESPACE_ACTIONS || (process.env.KUBERNETES_SERVICE_HOST ? 'shared' : 'single');
    if (mode === 'single') return mode;
    if (mode === 'shared' && process.env.REDIS_URL && process.env.SESSION_SECRET) {
        const { getRedis } = nodeRequire('../../db.js') as typeof import('../../db.js');
        if (getRedis()?.status === 'ready') return mode;
    }
    return 'read-only';
}

export function oneSpaceCapabilities(req: unknown) {
    if (!oneSpaceAvailable(req)) return {};
    return actionMode() === 'read-only' ? { oneSpacePageVersion: 1 }
        : { oneSpacePageVersion: 2, oneSpaceScreenOnly: true, oneSpaceFlow: true, oneSpaceDocument: true };
}
