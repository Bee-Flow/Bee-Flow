/**
 * The collaborators of saving an app's data model object by object (./saveModelParts.mts) over the
 * real stores, with the checks of the editor's whole-model save: the model's own validation and every
 * row filter in the bounded SQL subset; after a save the connector syncs are scheduled again, as the
 * editor's save does.
 */

import { createRequire } from 'node:module';
import type { ModelDeps } from './saveModelParts.mts';

const nodeRequire = createRequire(import.meta.url);
type Obj = Record<string, unknown>;
type Table = { key?: string; access?: { rowFilters?: Record<string, unknown> } };

/** The model's validation and its row filters, as the editor's save checks them. */
export function checkModel(model: Obj): string[] {
    const { validateDataModel } = nodeRequire('../../appStudio/dataModel') as { validateDataModel: (m: unknown) => { errors: string[] } };
    const rls = nodeRequire('../../appStudio/rlsGateway') as { validateRowFilter: (f: unknown, t: unknown) => { ok: boolean; errors: string[] } };
    const errors = [...validateDataModel(model).errors];
    for (const t of (Array.isArray(model.tables) ? model.tables : []) as Table[]) {
        const filters = t && t.access && typeof t.access.rowFilters === 'object' ? t.access.rowFilters : null;
        for (const role of Object.keys(filters || {})) {
            const { ok, errors: e } = rls.validateRowFilter((filters as Record<string, unknown>)[role], t);
            if (!ok) errors.push(`table "${t.key}" role "${role}": ${e.join('; ')}`);
        }
    }
    return errors;
}

type Said = import('../../appStudio/goLive/say.mts').Said;

/**
 * What the check of the live app would ask the owner before this model could be saved, as a dry
 * run (nothing is written, nothing audited): its acknowledgement and reason lines, else its
 * sentence. Empty when it asks nothing, and when it refuses outright (a refusal no answer meets:
 * the save itself answers it, to the builder as to the owner).
 */
export async function liveCheckAsks(app: { id: string; userId: string }, current: unknown, next: unknown): Promise<Said[]> {
    // The check the save itself meets (installed at boot: appStudio/goLive/modelGate.mts), as a dry run.
    const gate = nodeRequire('../../stores/studioAppData/modelSaveGate') as {
        previewGoLive: (input: Record<string, unknown>) => Promise<{ code: string; message: string; details: Record<string, unknown> } | null>;
    };
    const verdict = await gate.previewGoLive({ appId: app.id, ownerId: app.userId, currentModel: current, model: next, goLive: { acks: [], reasons: [], actorId: app.userId } });
    if (!verdict || verdict.code === 'golive.blocked') return [];
    const details = verdict.details as { lines?: Array<{ need?: string; text?: string; msg?: Said['msg'] }>; sentence?: string; sentenceMsg?: Said['msg'] };
    const asks = (details.lines ?? []).filter((l) => (l.need === 'ack' || l.need === 'reason') && l.text);
    if (asks.length) return asks.map((l) => ({ text: String(l.text), msg: l.msg ?? { key: 'studio_builders.reason_live_check' } }));
    return [{ text: details.sentence || verdict.message, msg: details.sentenceMsg ?? { key: 'studio_builders.reason_live_check' } }];
}

export function defaultModelDeps(): ModelDeps {
    const data = () => nodeRequire('../../stores/studioAppDataStore') as Record<string, (...a: unknown[]) => Promise<unknown>>;
    const platform = () => nodeRequire('../../stores/studioApp/platformStores.mts') as typeof import('../../stores/studioApp/platformStores.mts');
    const versions = () => nodeRequire('../../stores/studioAppData/dataModelVersions.mts') as typeof import('../../stores/studioAppData/dataModelVersions.mts');
    const audit = () => nodeRequire('../../appStudio/buildAudit.mts') as typeof import('../../appStudio/buildAudit.mts');
    return {
        getModel: async (app) => {
            const meta = await data().getDataModel(app.id, app.userId) as { model?: unknown; modelVersion?: number } | null;
            return meta ? { model: meta.model ?? null, modelVersion: Number(meta.modelVersion ?? 0) } : null;
        },
        saveModel: async (app, model, opts) => await data().saveDataModel(app.id, app.userId, model, { convertTypes: true, onUnconvertible: 'refuse', ...opts }) as ReturnType<ModelDeps['saveModel']>,
        checkModel,
        checkLive: liveCheckAsks,
        afterSave: async (app, model) => {
            try {
                const synced = (Array.isArray(model.connectors) ? model.connectors as Array<{ id?: string; sync?: { tableId?: string } }> : [])
                    .filter((c) => c && c.sync && c.sync.tableId).map((c) => c.id);
                await data().reconcileSyncStates(app.id, app.userId, synced);
                const { importTargetsOf } = nodeRequire('../../appStudio/emptyAppData.mts') as { importTargetsOf: (m: unknown) => unknown };
                await data().forgetImportsOfGoneTables(app.id, importTargetsOf(model));
            } catch (err) {
                (nodeRequire('../../utils/bestEffort') as { bestEffort: (where: string, e: unknown) => void }).bestEffort('usecases/studioApps/modelDeps:afterSave', err);
            }
        },
        reconcile: (appId, hashes, inScope, actorId) => platform().reconcileRevisions(appId, hashes, inScope, actorId),
        pending: () => platform().pendingChangeStore(),
        audit: (action, app, actorId, details) => audit().recordBuildEvent(action, app, actorId, details),
        heldNotice: (app, builderId, count) => (nodeRequire('../../appStudio/buildNotices.mts') as typeof import('../../appStudio/buildNotices.mts')).changesHeld(app, builderId, count),
        settledNotice: (app) => (nodeRequire('../../appStudio/buildNotices.mts') as typeof import('../../appStudio/buildNotices.mts')).waitingSettled({ ...app, name: app.name ?? null }),
        listVersions: async (appId) => { await data().initDB(); return versions().listModelVersions(platform().appDb, appId); },
        getVersion: async (appId, version) => { await data().initDB(); return versions().getModelVersion(platform().appDb, appId, version); },
    };
}
