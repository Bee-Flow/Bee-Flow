/**
 * What travels with each app of a Solution besides its definition and data model: the app parts of
 * App Studio's register (appStudio/appParts.mts), each under its own key on the captured app; the
 * saved tests only when the person chose so (`tests`), the group ids of personas only to the Solution's own
 * stages (`keepGroups`). A part that cannot be read is left out, and
 * the warnings say so.
 */

import { createRequire } from 'node:module';

const nodeRequire = createRequire(import.meta.url);

type Carried = { parts: Record<string, unknown>; warnings: string[] };
type AppParts = { captureAppParts: (appId: string, choice?: { tests?: boolean; keepGroups?: boolean }) => Promise<Carried> };

// appStudio/ is a feature: its modules are looked up by name (core/featureModules.js).
const appParts = (): AppParts =>
    (nodeRequire('../../core/featureModules') as { featureModule: (n: string) => unknown }).featureModule('appStudio/appParts') as AppParts;

/** Adds the parts of each app in `sources` to the captured app at the same index. */
export async function addAppParts(sources: ReadonlyArray<{ id: string }>, captured: Array<Record<string, unknown>>, warnings: string[], { tests = false, keepGroups = false }: { tests?: boolean; keepGroups?: boolean } = {}): Promise<void> {
    for (const [i, app] of sources.entries()) {
        const carried = await appParts().captureAppParts(app.id, { tests, keepGroups });
        Object.assign(captured[i], carried.parts);
        warnings.push(...carried.warnings);
    }
}
