/**
 * The collaborators of saving an app part by part (./saveParts.mts) over the real stores, and the
 * check every saved definition passes: the same as the editor's whole-app save (the byte ceiling,
 * canonicalize, the server's own build of React blocks, validation with data references as
 * warnings), so a part save can never store what a whole save would refuse.
 */

import { createRequire } from 'node:module';
import type { App, Checked, PartDeps } from './saveParts.mts';

const nodeRequire = createRequire(import.meta.url);
type Obj = Record<string, unknown>;

/** The check of a whole definition before it is stored. */
export async function checkDefinition(def: Obj, app: App): Promise<Checked> {
    const { LIMITS } = nodeRequire('../../appStudio/componentSpecs') as { LIMITS: { MAX_DEFINITION_BYTES: number } };
    if (Buffer.byteLength(JSON.stringify(def)) > LIMITS.MAX_DEFINITION_BYTES) {
        return { ok: false, status: 413, body: { error: `App definition exceeds ${LIMITS.MAX_DEFINITION_BYTES} bytes` } };
    }
    const { canonicalizeAppDefinition } = nodeRequire('../../appStudio/canonicalize') as { canonicalizeAppDefinition: (d: unknown) => { def: Obj; repairs: unknown[]; refused?: boolean } };
    const { def: canonical, repairs, refused } = canonicalizeAppDefinition(def);
    if (refused) {
        const { schemaNewerBody } = nodeRequire('../../appStudio/schemaSince.mts') as { schemaNewerBody: (d: unknown) => Obj };
        return { ok: false, status: 422, body: schemaNewerBody(def) };
    }
    let dataRefs: Obj = {};
    try {
        dataRefs = await (nodeRequire('./appHelpers') as { loadDataRefs: (id: string, owner: string) => Promise<Obj> }).loadDataRefs(app.id, app.userId);
    } catch (err) {
        (nodeRequire('../../utils/bestEffort') as { fallback: (where: string, e: unknown) => void }).fallback('usecases/studioApps/partDeps:dataRefs', err);
    }
    // The server's own builds, as the whole save makes them: React blocks, and a stale pin of the
    // code components built again against the app's data model.
    const { buildDefinitionCode } = nodeRequire('../../appStudio/code/definitionBuild.mts') as typeof import('../../appStudio/code/definitionBuild.mts');
    await buildDefinitionCode(canonical, { appId: app.id, userId: app.userId, dataModel: dataRefs.dataModel });
    const { validateAppDefinition } = nodeRequire('../../appStudio/validate') as { validateAppDefinition: (d: Obj, o: Obj) => { ok: boolean; errors: unknown[]; warnings: unknown[] } };
    const { ok, errors, warnings } = validateAppDefinition(canonical, { ...dataRefs, dataRefsAsWarnings: true });
    if (!ok) return { ok: false, status: 422, body: { error: 'App definition failed validation', errors, warnings } };
    return { ok: true, def: canonical, warnings, repairs };
}

export function defaultPartDeps(): PartDeps {
    const store = () => nodeRequire('../../stores/studioAppStore') as {
        getStudioApp: PartDeps['getApp']; saveDefinition: PartDeps['saveDefinition'];
    };
    const platform = () => nodeRequire('../../stores/studioApp/platformStores.mts') as typeof import('../../stores/studioApp/platformStores.mts');
    const audit = () => nodeRequire('../../appStudio/buildAudit.mts') as typeof import('../../appStudio/buildAudit.mts');
    return {
        getApp: (id) => store().getStudioApp(id),
        saveDefinition: (id, ownerId, def, opts) => store().saveDefinition(id, ownerId, def, opts),
        reconcile: (appId, hashes, inScope, actorId) => platform().reconcileRevisions(appId, hashes, inScope, actorId),
        pending: () => platform().pendingChangeStore(),
        check: checkDefinition,
        audit: (action, app, actorId, details) => audit().recordBuildEvent(action, app, actorId, details),
        heldNotice: (app, builderId, count) => (nodeRequire('../../appStudio/buildNotices.mts') as typeof import('../../appStudio/buildNotices.mts')).changesHeld(app, builderId, count),
        settledNotice: (app) => (nodeRequire('../../appStudio/buildNotices.mts') as typeof import('../../appStudio/buildNotices.mts')).waitingSettled({ ...app, name: app.name ?? null }),
    };
}
