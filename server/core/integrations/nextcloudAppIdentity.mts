import { isActiveAccount } from '../../auth/accountStatusGate.js';

interface Owner {
    id?: string;
    status?: string | null;
    organizationId?: string | null;
    provider?: string | null;
    appPassword?: unknown;
}

/**
 * Supply identity only. The Nextcloud client reads the current credential
 * for the owner at the point of use. It can be revoked between these calls.
 * Nothing from the credential or a browser session belongs in this object.
 */
export function nextcloudAppIdentity(userId: string, owner: Owner | null | undefined) {
    if (!owner?.appPassword || owner.id !== userId || !isActiveAccount(owner)) return null;
    return {
        user: { id: userId, organizationId: owner.organizationId || null, provider: owner.provider || 'local', ncUid: null },
        automationProviders: {},
        _source: 'app-password',
    };
}
