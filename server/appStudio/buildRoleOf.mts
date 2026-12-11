/**
 * How someone builds a Studio app: its owner, a builder of it (the app-builder role, while they are
 * still a member of the app's organisation), or neither. One rule for every door: the editor's
 * routes (routes/studioApps/access.js), the AI builder's turn, and the Studio MCP tools
 * (./mcpOwnerOnly.mts), so a builder who left the organisation is a stranger everywhere.
 */

import { createRequire } from 'node:module';

const nodeRequire = createRequire(import.meta.url);

export type BuildApp = { id: string; userId: string; organizationId?: string | null };
type User = { organizationId?: string | null; groups?: unknown } | null;
type UserStore = { getUser: (id: string) => Promise<User>; getAllGroups: () => Promise<unknown[]> };

/** 'owner', 'builder' or null. Fails closed: a lookup that fails makes nobody a builder. */
export async function buildRoleOf(app: BuildApp | null | undefined, userId: string | null | undefined): Promise<'owner' | 'builder' | null> {
    if (!app || !userId) return null;
    if (app.userId === userId) return 'owner';
    const { builderStore } = nodeRequire('../stores/studioApp/platformStores.mts') as typeof import('../stores/studioApp/platformStores.mts');
    const { fallback } = nodeRequire('../utils/bestEffort') as { fallback: <T>(tag: string, err: unknown, value: T) => T };
    const isBuilder = await builderStore().isBuilder(app.id, userId).catch((e: unknown) => fallback('appStudio/buildRoleOf:isBuilder', e, false));
    if (!isBuilder) return null;
    return await isMemberOfAppOrg(app, userId) ? 'builder' : null;
}

/** Whether the person is a member of the app's organisation (the owner's, for an app without one of its own). */
export async function isMemberOfAppOrg(app: BuildApp, userId: string): Promise<boolean> {
    const userStore = nodeRequire('../stores/userStore') as UserStore;
    const appAudience = nodeRequire('./appAudience') as { resolveOwnerOrgId: (id: string, store: UserStore) => Promise<string | null> };
    const { isMemberOfOrg } = nodeRequire('../auth/orgMembership') as { isMemberOfOrg: (user: User, groups: unknown[], orgId: string | null) => boolean };
    const orgId = app.organizationId || await appAudience.resolveOwnerOrgId(app.userId, userStore);
    const [user, groups] = await Promise.all([userStore.getUser(userId), userStore.getAllGroups()]);
    return isMemberOfOrg(user, groups, orgId);
}
