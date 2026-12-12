/**
 * Who holds the app-builder role of an app: its owner and the people who build it next to the
 * owner (stores/studioApp/builders.mts). The check before publication asks this when it looks for
 * a second person under the policy `block` (goLive/secondPerson.mts): that person holds the role
 * and is never the one who made the change. Registered at boot (boot/lateBoundPorts.js).
 */

import { createRequire } from 'node:module';
import type { BuilderStore } from '../stores/studioApp/builders.mts';

const nodeRequire = createRequire(import.meta.url);

type App = { id: string; userId: string };

/** How a listed person is checked: the role on this app (./buildRoleOf.mts), and whether they may build apps at all. */
export type RoleChecks = {
    roleOf?: (app: App, userId: string) => Promise<'owner' | 'builder' | null>;
    /** manage_apps and the App Studio grant (routes/studioApps/access.js canBuildApps, handed in at boot). */
    mayBuild?: (userId: string) => Promise<boolean>;
};

/**
 * The owner first, then every builder of the app, each once: only those who hold the role now (a
 * builder still a member of the app's organisation) and may build apps. A failing check leaves the
 * person out.
 */
export async function appBuilderIds(app: App & { organizationId?: string | null }, store?: Pick<BuilderStore, 'listBuilders'>, checks: RoleChecks = {}): Promise<string[]> {
    const builders = store ?? (nodeRequire('../stores/studioApp/platformStores.mts') as typeof import('../stores/studioApp/platformStores.mts')).builderStore();
    const rows = await builders.listBuilders(app.id);
    const listed = [...new Set([app.userId, ...rows.map((r) => r.userId)].filter((id) => typeof id === 'string' && id))];
    const roleOf = checks.roleOf ?? ((a: App, id: string) => (nodeRequire('./buildRoleOf.mts') as typeof import('./buildRoleOf.mts')).buildRoleOf(a, id));
    const out: string[] = [];
    for (const id of listed) {
        const holds = await roleOf(app, id).then((role) => role !== null, () => false)
            && (!checks.mayBuild || await checks.mayBuild(id).catch(() => false));
        if (holds) out.push(id);
    }
    return out;
}
