/** A mailbox for an unattended assignment must be the owner's own connection and be allowed for this run. */
import { createRequire } from 'node:module';
import { policyOfOwner, runRefusalOf, type CoworkPolicy } from '../entitlements/coworkPolicy.mts';

const nodeRequire = createRequire(import.meta.url);
type Account = { accessToken?: unknown };
type Session = Account & { oauthProvider?: string | null; automationProviders?: Record<string, Account | undefined> };
type Gate = { isAppOn: (id: string) => boolean; effectiveIntegrations: Set<string> | null };
type Access = {
    policy: (id: string) => Promise<CoworkPolicy>;
    gate: (options: { userId: string; session: Session }) => Promise<Gate>;
};
const providers = [
    { id: 'gmail', account: 'google', apps: ['gmail'] },
    { id: 'msgraph', account: 'microsoft', apps: ['outlook', 'outlook-readonly'] },
] as const;

function access(): Access {
    return {
        policy: policyOfOwner,
        gate: options => (nodeRequire('../integrations/integrationTools.js') as { resolveRuntimeAppGate: Access['gate'] }).resolveRuntimeAppGate(options),
    };
}

/** An unlabelled legacy credential is not proof of either account. Never infer one provider from another. */
export async function allowedMailProviders(userId: string, session: Session | null, deps: Access = access()): Promise<string[]> {
    if (!session) return [];
    const connected = providers.filter(({ account }) => (session.oauthProvider === account && !!session.accessToken)
        || !!session.automationProviders?.[account]?.accessToken);
    if (!connected.length) return [];
    try {
        const [policy, gate] = await Promise.all([deps.policy(userId), deps.gate({ userId, session })]);
        if (runRefusalOf(policy) || !gate.effectiveIntegrations) return [];
        const allowed = (app: string) => (policy.unattendedApps === null || policy.unattendedApps.includes(app)) && gate.isAppOn(app);
        return connected.filter(({ apps }) => apps.some(allowed)).map(({ id }) => id);
    } catch {
        // A temporary failure is an empty choice, never permission to read the mailbox.
        return [];
    }
}

/** The active account used for the provider read. Check the same permissions again for existing subscriptions. */
export async function mailboxAuth(userId: string, provider: 'gmail' | 'outlook'): Promise<Record<string, unknown> | null> {
    const auth = nodeRequire('../../auth/automationAuth.js') as { getProviderAuth: (id: string, account: string) => Promise<Record<string, unknown> | null> };
    const oauthProvider = provider === 'gmail' ? 'google' : 'microsoft';
    const cred = await auth.getProviderAuth(userId, oauthProvider);
    if (!cred?.accessToken) return null;
    const allowed = await allowedMailProviders(userId, { oauthProvider, accessToken: cred.accessToken });
    return allowed.length > 0 ? cred : null;
}

export async function canReadMailbox(userId: string, provider: 'gmail' | 'outlook'): Promise<boolean> {
    return !!await mailboxAuth(userId, provider);
}

/** A polling pass can start long after configuration. Other subscriptions have their own provider checks. */
export async function mayPollCoworkMail(
    sub: { userId: string; provider: string; eventType: string; coworkScheduleId?: string | null },
    session: Session,
): Promise<boolean> {
    if (!sub.coworkScheduleId || sub.eventType !== 'mail.new') return true;
    return (await allowedMailProviders(sub.userId, session)).includes(sub.provider);
}
