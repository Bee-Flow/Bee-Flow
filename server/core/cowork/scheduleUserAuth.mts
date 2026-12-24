/**
 * The credentials a Cowork run as its agent runs on (./agentScheduleRun.js).
 *
 * Default path: the long-lived encrypted vault (`automation_credentials`) with auto-refresh, so the schedule works
 * while the user is offline. The legacy session-borrow path stays behind AUTOMATION_AUTH_LEGACY=1.
 *
 * The agent runtime offers and runs the integration tools off `userAuth.session` (agentRuntime/toolStackAssembly,
 * toolRound/dispatch). Without one, a run gets no Google tools and no Microsoft tool beyond Outlook's own vault
 * fallback; so the vault path also hands over a session, in the direct-chat shape the automation runner builds
 * (automationRunner/sessionResolution).
 */

import { createRequire } from 'node:module';

const nodeRequire = createRequire(import.meta.url);

type Built = {
    accessToken?: string | null;
    refreshToken?: string | null;
    expiresAt?: number | null;
    oauthProvider?: string | null;
    oauthScope?: string;
    oauthConnectionId?: string;
    automationProviders?: Record<string, unknown>;
};
type BuildUserAuth = (userId: string, opts: { enabledIntegrations: string[] }) => Promise<Built | null>;
type BorrowedSession = {
    accessToken?: string | null;
    appPassword?: { username?: string; password?: string } | null;
    encryptionKey?: string | null;
    user?: { organizationId?: string | null } | null;
} | null | undefined;

export type ScheduleTaskRef = { userId: string };
export type ScheduleAgentRef = { organization_id?: string | null; config?: { enabledIntegrations?: unknown } | null };

/** The legacy path: borrow the user's last browser session (AUTOMATION_AUTH_LEGACY=1). */
async function borrowedUserAuth(task: ScheduleTaskRef, agent: ScheduleAgentRef, resolveUserSession: (userId: string) => Promise<BorrowedSession>) {
    const session = await resolveUserSession(task.userId);
    return {
        accessToken: session?.accessToken || null,
        nextcloudUrl: null,
        appPasswordUsername: session?.appPassword?.username || null,
        appPassword: session?.appPassword?.password || null,
        encryptionKey: session?.encryptionKey || null,
        userId: task.userId,
        session,
        userOrgId: session?.user?.organizationId || agent.organization_id || null,
    };
}

/** The direct-chat-shaped session of a vault run. */
function vaultSession(userId: string, userOrgId: string | null, built: Built) {
    return {
        user: { id: userId, organizationId: userOrgId },
        userId,
        accessToken: built.accessToken,
        refreshToken: built.refreshToken,
        expiresAt: built.expiresAt,
        oauthProvider: built.oauthProvider,
        oauthScope: built.oauthScope,
        oauthConnectionId: built.oauthConnectionId,
        automationProviders: built.automationProviders || {},
    };
}

export async function buildScheduleUserAuth(
    task: ScheduleTaskRef,
    agent: ScheduleAgentRef,
    resolveUserSession: (userId: string) => Promise<BorrowedSession>,
    buildUserAuth: BuildUserAuth,
) {
    const { automationAuthLegacy } = nodeRequire('../../utils/automationAuthLegacy') as { automationAuthLegacy: () => string | undefined };
    if (automationAuthLegacy() === '1') return borrowedUserAuth(task, agent, resolveUserSession);
    const enabled = agent?.config?.enabledIntegrations;
    const built = await buildUserAuth(task.userId, { enabledIntegrations: Array.isArray(enabled) ? enabled : [] });
    // buildUserAuth already paused dependent schedules and sent a reauth notification: the run fails with this.
    if (!built) throw new Error('needs_reauth: required OAuth provider expired or revoked');
    const userOrgId = agent.organization_id || null;
    return {
        accessToken: built.accessToken,
        refreshToken: built.refreshToken,
        oauthProvider: built.oauthProvider,
        automationProviders: built.automationProviders,
        nextcloudUrl: null,
        appPasswordUsername: null,
        appPassword: null,
        encryptionKey: null,
        userId: task.userId,
        userOrgId,
        session: vaultSession(task.userId, userOrgId, built),
    };
}
