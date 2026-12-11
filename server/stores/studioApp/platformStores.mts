/**
 * The stores beside an app's definition document, over the app database (../../db) and the
 * studio app store's init: the app-builder role (./builders.mts), the revisions per part
 * (./partRevisions.mts) and the changes that wait for the owner (./pendingChanges.mts). One place,
 * so a route and a use case get the same wiring and a test hands in its own database through the
 * factories.
 */

import { createRequire } from 'node:module';
import { makeBuilderStore, type BuilderStore, type Queryable } from './builders.mts';
import { makePendingChangeStore, type PendingChangeStore } from './pendingChanges.mts';
import { reconcileParts, type PartRevision } from './partRevisions.mts';

const nodeRequire = createRequire(import.meta.url);

/** The app database as the stores here query it. */
export const appDb: Queryable = {
    query: (sql, params) => (nodeRequire('../../db') as { run: Queryable['query'] }).run(sql, params),
};

/** The studio app store's init: the tables in ./platformSchema.mts are created there. */
export const platformReady = (): Promise<unknown> => (nodeRequire('../studioAppStore') as { ready: Promise<unknown> }).ready;

export function builderStore(): BuilderStore {
    return makeBuilderStore(appDb, { ready: platformReady });
}

export function pendingChangeStore(): PendingChangeStore {
    return makePendingChangeStore(appDb, { ready: platformReady });
}

export async function reconcileRevisions(appId: string, hashes: Map<string, string>, inScope: (part: string) => boolean, actorId: string | null): Promise<Map<string, PartRevision>> {
    await platformReady();
    return reconcileParts(appDb, appId, hashes, inScope, actorId);
}
