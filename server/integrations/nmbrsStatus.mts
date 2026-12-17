/** Local configuration only. No provider call and no token refresh. */
import { clientConfigFor, oauthDeps, subscriptionKeyFor } from './nmbrsOAuth.mts';

export async function apiModeFor(userId: string): Promise<'rest' | 'soap'> {
    return await oauthDeps.configStore().getSecret(`nmbrs_api_mode_user_${userId}`) === 'rest' ? 'rest' : 'soap';
}

/** The settings screen shows REST setup even while the selected transport is SOAP. */
export async function restStatus(userId: string, credentialStatus?: string) {
    const client = await clientConfigFor(userId);
    const hasSubscriptionKey = !!(await subscriptionKeyFor(userId));
    const hasClient = !!(client.clientId && client.clientSecret);
    return {
        configured: hasSubscriptionKey && hasClient,
        hasSubscriptionKey, hasClient,
        connected: credentialStatus === 'active',
        needsReauth: credentialStatus === 'needs_reauth',
    };
}

export async function nmbrsStatus(userId: string, credentialStatus?: string) {
    const mode = await apiModeFor(userId);
    const missing: string[] = [];
    if (mode === 'rest') {
        const { hasSubscriptionKey, hasClient, configured, connected, needsReauth } = await restStatus(userId, credentialStatus);
        if (!hasSubscriptionKey) missing.push('subscriptionKey');
        if (!hasClient) missing.push('oauthClient');
        if (!connected) missing.push(needsReauth ? 'reauthorization' : 'authorization');
        return { mode, configured, connected, needsReauth, missing };
    }
    const store = oauthDeps.configStore();
    for (const key of ['subdomain', 'email', 'token']) {
        if (!await store.getSecret(`nmbrs_${key}_user_${userId}`)) missing.push(key);
    }
    const configured = missing.length === 0;
    // SOAP has no grant to inspect. Presence of all three settings is the only local signal.
    return { mode, configured, connected: configured, needsReauth: false, missing };
}
