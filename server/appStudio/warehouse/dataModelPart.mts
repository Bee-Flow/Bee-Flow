/**
 * The data model's sources as an app part (the register in ../appParts.mts). The sources
 * themselves (a connector with a load block) and their recipes travel inside the data model; the
 * loaded data does not (a template never seeds a raw table: templateCapture.js) and neither do
 * the connections (a source names the owner's saved connection, which the new owner sets up).
 *
 * What this part carries is the list of sources, so the app that receives them knows which ones
 * to hold: every source arrives PAUSED and unconfirmed. It loads nothing until the new owner
 * confirms it in the Sources tab (sourceState.mts), with the new owner's own connection.
 */

import { createRequire } from 'node:module';

import { loadSources } from '../../core/dataEngine/dataModel/warehouseWords.mts';
import { auditWarehouse } from './audit.mts';

const nodeRequire = createRequire(import.meta.url);

export type SourceItem = { sourceId: string };
const ID_RE = /^conn_[a-z0-9_]{1,40}$/;
const MAX_ITEMS = 300;

export async function captureSources(appId: string): Promise<SourceItem[]> {
    const app = await (nodeRequire('../../stores/studioAppStore') as { getStudioApp: (id: string) => Promise<{ id: string; userId: string } | null> }).getStudioApp(appId);
    if (!app) return [];
    const meta = await (nodeRequire('../../stores/studioAppDataStore') as { getDataModel: (a: string, o: string) => Promise<{ model?: unknown } | null> }).getDataModel(app.id, app.userId);
    return loadSources(meta?.model).map((c) => ({ sourceId: String(c.id) })).filter((i) => ID_RE.test(i.sourceId));
}

export function sanitizeSources(raw: unknown): { items: SourceItem[]; warnings: string[] } {
    const list = Array.isArray(raw) ? raw : [];
    const items = list
        .filter((i): i is { sourceId: string } => !!i && typeof i === 'object' && typeof (i as { sourceId?: unknown }).sourceId === 'string' && ID_RE.test((i as { sourceId: string }).sourceId))
        .slice(0, MAX_ITEMS)
        .map((i) => ({ sourceId: i.sourceId }));
    const dropped = list.length - items.length;
    return { items, warnings: dropped > 0 ? [`${dropped} source(s) were not understood and are left out.`] : [] };
}

export type InstallDeps = {
    states: Pick<import('./sourceState.mts').SourceStates, 'setPaused'>;
    audit: typeof auditWarehouse;
    /** The organisation of the app (the audit event's), or null. */
    orgOf: (appId: string) => Promise<string | null>;
};

function realInstallDeps(): InstallDeps {
    return {
        states: (nodeRequire('./sourceState.mts') as typeof import('./sourceState.mts')).sourceStates(),
        audit: auditWarehouse,
        orgOf: async (appId) => (await (nodeRequire('../../stores/studioAppStore') as { getStudioApp: (id: string) => Promise<{ organizationId?: string | null } | null> }).getStudioApp(appId))?.organizationId ?? null,
    };
}

/** The sources arrive paused (`installed`), written to the audit list as a pause by the installing user. */
export async function installSources(appId: string, items: SourceItem[], userId = 'system', given: Partial<InstallDeps> = {}): Promise<{ added: number; warnings: string[] }> {
    const deps = { ...realInstallDeps(), ...given };
    const ids = items.map((i) => i.sourceId);
    await deps.states.setPaused(appId, ids, true, 'installed');
    if (ids.length) await deps.audit('studio_wh_source_paused', { type: 'studio_app', id: appId, orgId: await deps.orgOf(appId) }, userId, { sourceIds: ids, reason: 'installed' });
    return {
        added: ids.length,
        warnings: ids.length ? [`${ids.length} source(s) arrived paused: they load nothing until the owner confirms them in the Sources tab, with the owner's own connection.`] : [],
    };
}

// ── Model tables ─────────────────────────────────────────────────────────────
// Their recipes travel inside the data model; their rows do not (a template never seeds a table in
// a layer). This part carries which model tables the app has, so the app that receives them says
// what holds for them: they arrive EMPTY and readable by the new owner alone, whatever access they
// had (the save gives every new model table the starting access, modelAccess.mts), and they fill
// when their source has loaded (`refresh: "after_upstream"`) or the owner refreshes them.

export type ModelItem = { tableId: string };
const TABLE_ID_RE = /^tbl_[a-z0-9_]{1,40}$/;

export async function captureModelTables(appId: string): Promise<ModelItem[]> {
    const app = await (nodeRequire('../../stores/studioAppStore') as { getStudioApp: (id: string) => Promise<{ id: string; userId: string } | null> }).getStudioApp(appId);
    if (!app) return [];
    const meta = await (nodeRequire('../../stores/studioAppDataStore') as { getDataModel: (a: string, o: string) => Promise<{ model?: unknown } | null> }).getDataModel(app.id, app.userId);
    const { modelTablesOf } = nodeRequire('./modelCopies.mts') as typeof import('./modelCopies.mts');
    return modelTablesOf(meta?.model).map((t) => ({ tableId: String(t.id) })).filter((i) => TABLE_ID_RE.test(i.tableId));
}

export function sanitizeModelTables(raw: unknown): { items: ModelItem[]; warnings: string[] } {
    const list = Array.isArray(raw) ? raw : [];
    const items = list
        .filter((i): i is { tableId: string } => !!i && typeof i === 'object' && typeof (i as { tableId?: unknown }).tableId === 'string' && TABLE_ID_RE.test((i as { tableId: string }).tableId))
        .slice(0, MAX_ITEMS)
        .map((i) => ({ tableId: i.tableId }));
    const dropped = list.length - items.length;
    return { items, warnings: dropped > 0 ? [`${dropped} model table(s) were not understood and are left out.`] : [] };
}

/** The model tables arrive empty and the owner's alone: said once, and written to the audit list. */
export async function installModelTables(appId: string, items: ModelItem[], userId = 'system', given: Partial<InstallDeps> = {}): Promise<{ added: number; warnings: string[] }> {
    const deps = { ...realInstallDeps(), ...given };
    const ids = items.map((i) => i.tableId);
    if (ids.length) await deps.audit('studio_wh_model_installed', { type: 'studio_app', id: appId, orgId: await deps.orgOf(appId) }, userId, { tableIds: ids });
    return {
        added: ids.length,
        warnings: ids.length ? [`${ids.length} model table(s) arrived empty and readable by you alone: they fill when their source has loaded, and you give roles access in Data, Models.`] : [],
    };
}
