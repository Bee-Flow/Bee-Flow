/**
 * Over MCP only the owner builds an app. A builder of it (./buildRights.mts) builds in the App Studio
 * editor, where the AI builder saves part by part as that builder and what the owner must confirm
 * waits for the owner; a token has no such turn yet, so its calls are refused plainly rather than
 * with the "not found" a stranger gets (./mcpBuilder.js loadDraft).
 */

import { createRequire } from 'node:module';

const nodeRequire = createRequire(import.meta.url);

export const BUILDER_OVER_MCP = 'Only the owner of this app can build it over MCP. You are a builder of this app: make your changes in the App Studio editor, where what the owner must confirm waits for them.';

/** What a builder of the app hears from a Studio MCP tool that reads or runs the app as its owner (the run log, a run). */
export const BUILDER_TOOL_OVER_MCP = 'Only the owner of this app can use this tool over MCP: it reads or runs the app as its owner. You are a builder of this app; ask the owner, or check your changes in the App Studio editor.';

type AppRow = { id: string; userId: string; organizationId?: string | null };

/** How the token's user builds the app (./buildRoleOf.mts): the builder role holds only while they are a member of the app's organisation. */
export type RoleOf = (app: AppRow, userId: string) => Promise<'owner' | 'builder' | null>;

/** May this person build apps at all (manage_apps and the App Studio grant): handed in at boot (boot/lateBoundPorts.js). */
let mayBuild: ((userId: string) => Promise<boolean>) | null = null;
export function setMayBuildApps(fn: ((userId: string) => Promise<boolean>) | null): void {
    mayBuild = fn;
}

/** `roleOf`, where the builder role holds only while the person may build apps, as on every editor door. */
export function withBuildRight(roleOf: RoleOf, may: () => ((userId: string) => Promise<boolean>) | null): RoleOf {
    return async (app, userId) => {
        const role = await roleOf(app, userId);
        const check = may();
        if (role !== 'builder' || !check) return role;
        return await check(userId).catch(() => false) ? 'builder' : null;
    };
}

export const roleOfApp: RoleOf = withBuildRight(
    (app, userId) => (nodeRequire('./buildRoleOf.mts') as typeof import('./buildRoleOf.mts')).buildRoleOf(app, userId),
    () => mayBuild,
);

const notFound = (appId: string): string => `App "${appId}" not found, or this token's user cannot edit it. Call studio_list_apps for the ids you own.`;

/**
 * Why this token's user may not build the app over MCP, or null for its owner. Fails closed: a
 * lookup that fails answers as for a stranger, and so does a builder who left the organisation.
 */
export async function notOwnerRefusal(app: AppRow | null, appId: string, userId: string, roleOf: RoleOf = roleOfApp): Promise<string | null> {
    const appStore = nodeRequire('../stores/studioAppStore') as { canWriteStudioApp: (a: AppRow, u: string) => boolean };
    if (app && appStore.canWriteStudioApp(app, userId)) return null;
    return app && await roleOf(app, userId) === 'builder' ? BUILDER_OVER_MCP : notFound(appId);
}

/**
 * The refusal of an owner's MCP tool (the run log, a run) for someone who may not edit the app: the
 * plain owner-only sentence for a builder of it, the "not found" of a stranger for anyone else.
 * Without `roleOf` (a test's deps) everyone is a stranger.
 */
export async function mcpToolRefusal(app: AppRow | null, appId: string, userId: string, roleOf?: RoleOf): Promise<{ error: string }> {
    const builder = !!app && !!roleOf && await roleOf(app, userId).catch(() => null) === 'builder';
    return { error: builder ? BUILDER_TOOL_OVER_MCP : notFound(appId) };
}
