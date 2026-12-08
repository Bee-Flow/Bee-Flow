/**
 * An App Studio table as a LOOKUP TARGET (core/dataEngine/tableLookup.mts): the
 * table, read as one person, with the row rule of their role.
 *
 *   appTableTargetForAsker(appId, tableId, asker)   for a chat agent's datatable_query
 *       (core/tools/datatableTools.js, through featureModule('appStudio/tableLookupTarget'):
 *       core may not require a feature). The person asking must pass what the app's
 *       own routes ask, checked again on EVERY call:
 *         1. App Studio is available in their organisation (the app_studio capability,
 *            organisation-wide: the gate in front of /api/studio-apps);
 *         2. they may open the app (canReadStudioAppAsync: the owner, or a published app
 *            that reaches them through its organisation, a group or its project, with
 *            the use_apps permission);
 *         3. they hold a role in it (rlsGateway.resolveViewerRole); no role, no data.
 *       Then the table's read plan (stepDataSource.readPlan: an own table or one that
 *       reads a Studio datatable) and the access filter of that role.
 *   appTableTarget(app, model, table, { viewer, role })   for an AI step's lookup_table:
 *       the step already runs as its viewer with a resolved role; the same read plan and
 *       access filter as the step's contextSources.
 *
 * A refusal throws a TableTargetError. `app_table_forbidden` and `app_table_not_found`
 * are ANSWERS about this person (the caller leaves the table out of the tool), anything
 * else is "could not find out". A stranger to the app and a member of an app that was
 * unpublished hear the same sentence, so the answer does not tell whether an app exists.
 */

import { createRequire } from 'node:module';
import type { LookupTarget, LookupTableMeta, AccessFilter } from '../core/dataEngine/tableLookup.mts';

const nodeRequire = createRequire(import.meta.url);

type Obj = Record<string, unknown>;
type AppRow = Obj & { id: string; userId: string; organizationId?: string | null; isPublished?: boolean; name?: string };
type Model = { tables?: unknown[] } & Obj;
type TableDef = LookupTableMeta & { id?: string; key?: string; name?: string };
type Plan = { tableMeta: TableDef; role: string | null; viewer: Obj; dialect?: string; query: (sql: string, params: unknown[]) => Promise<unknown> };
export type Asker = { userId: string; orgIds?: Iterable<string>; userGroups?: string[]; homeOrgId?: string | null; identityError?: string | null };

export type TargetDeps = {
    getApp(appId: string): Promise<AppRow | null>;
    canReadApp(app: AppRow, userId: string, userGroups: string[], orgIds: string[]): Promise<boolean>;
    appStudioUsable(userId: string, orgId: string | null): Promise<boolean>;
    getModel(app: AppRow): Promise<Model | null>;
    resolveRole(app: AppRow, userId: string, model: Model, audience: { userGroups: string[] }): Promise<string | null>;
    withViewerAttributes(viewer: Obj, model: Model): Promise<Obj>;
    readPlan(app: AppRow, table: TableDef, viewer: Obj, role: string | null): Promise<Plan>;
    compileAccessFilter(tableMeta: TableDef, role: string | null, viewer: Obj, mode: string, opts: { dialect?: string }): AccessFilter;
};

export const ANSWERED_APP_TABLE_REFUSALS: ReadonlySet<string> = new Set(['app_table_forbidden', 'app_table_not_found']);

export class TableTargetError extends Error {
    errorClass: string;
    constructor(errorClass: string, message: string) {
        super(message);
        this.name = 'TableTargetError';
        this.errorClass = errorClass;
    }
}

const FORBIDDEN = 'That app table is not available to the person asking.';
/** Columns never offered: bookkeeping and the person who wrote a row. */
const SYSTEM_COLUMNS = new Set(['id', 'created_by', 'updated_by', 'org_id', 'deleted_at', 'created_at', 'updated_at']);
/** A file column holds a stored file's descriptor, not something to look up. */
const NOT_OFFERED_TYPES = new Set(['file']);

/** Whether App Studio is available to this person in their organisation (the orgWide gate of the app routes). */
async function appStudioUsableDefault(userId: string, orgId: string | null): Promise<boolean> {
    const ent = nodeRequire('../core/entitlements/entitlements') as {
        resolveEntitlements(ctx: Obj): Promise<{ degraded?: boolean; orgAvailable?: Record<string, string[]> } & Obj>;
        snapshotHas(snap: unknown, capId: string): boolean;
        registry: { getCapability(id: string): { kind: string } | null };
    };
    const cap = ent.registry.getCapability('app_studio');
    if (!cap) return false;
    let snap;
    try { snap = await ent.resolveEntitlements({ userId, orgId }); } catch { snap = null; }
    if (!snap || snap.degraded) throw new TableTargetError('app_table_unavailable', 'Could not check whether App Studio is available to the person asking.');
    if (ent.snapshotHas(snap, 'app_studio')) return true;
    const orgWide = snap.orgAvailable && Array.isArray(snap.orgAvailable[cap.kind]) ? snap.orgAvailable[cap.kind] : [];
    return orgWide.includes('app_studio');
}

function defaultDeps(): TargetDeps {
    const apps = () => nodeRequire('../stores/studioAppStore') as {
        getStudioApp(id: string): Promise<AppRow | null>;
        canReadStudioAppAsync(app: AppRow, userId: string, groups: string[], orgIds: string[]): Promise<boolean>;
    };
    const gateway = () => nodeRequire('./rlsGateway') as {
        resolveViewerRole(app: AppRow, userId: string, model: Model, audience: Obj): Promise<string | null>;
        compileAccessFilter(tableMeta: TableDef, role: string | null, viewer: Obj, mode: string, opts: Obj): AccessFilter;
    };
    return {
        getApp: (appId) => apps().getStudioApp(appId),
        canReadApp: (app, userId, groups, orgIds) => apps().canReadStudioAppAsync(app, userId, groups, orgIds),
        appStudioUsable: appStudioUsableDefault,
        getModel: async (app) => {
            const store = nodeRequire('../stores/studioAppDataStore') as { getDataModel(appId: string, ownerId: string): Promise<{ model?: Model } | null> };
            const meta = await store.getDataModel(app.id, app.userId);
            return meta && meta.model ? meta.model : null;
        },
        resolveRole: async (app, userId, model, audience) => (await gateway().resolveViewerRole(app, userId, model, audience)) || null,
        withViewerAttributes: (viewer, model) => (nodeRequire('./viewerAttributes.mts') as { withViewerAttributes(v: Obj, m: unknown): Promise<Obj> }).withViewerAttributes(viewer, model),
        readPlan: (app, table, viewer, role) => (nodeRequire('./stepDataSource') as { readPlan: TargetDeps['readPlan'] }).readPlan(app, table, viewer, role),
        compileAccessFilter: (tableMeta, role, viewer, mode, opts) => gateway().compileAccessFilter(tableMeta, role, viewer, mode, opts),
    };
}

function findTable(model: Model | null, tableId: string): TableDef | null {
    const tables = model && Array.isArray(model.tables) ? model.tables as TableDef[] : [];
    return tables.find((t) => t && (t.id === tableId || t.key === tableId)) || null;
}

/** The field keys of an app table a lookup may offer. */
export function appTableColumns(tableMeta: LookupTableMeta): string[] {
    return (Array.isArray(tableMeta?.fields) ? tableMeta.fields : [])
        .filter((f) => f && typeof f.key === 'string' && !SYSTEM_COLUMNS.has(f.key) && !NOT_OFFERED_TYPES.has(String(f.type)))
        .map((f) => f.key as string);
}

const nameOf = (v: { name?: unknown; key?: unknown; id?: unknown } | null | undefined, dflt: string): string => {
    const n = v && (typeof v.name === 'string' && v.name.trim() ? v.name : (v.key ?? v.id));
    return typeof n === 'string' && n ? n.slice(0, 80) : dflt;
};

/** The target of one table, read through `plan` with the access filter of `plan.role`. */
async function targetOf(app: AppRow, table: TableDef, who: { viewer: Obj; role: string | null }, named: { id: string; name: string }, d: TargetDeps): Promise<LookupTarget> {
    const plan = await d.readPlan(app, table, who.viewer, who.role);
    const accessFilter = d.compileAccessFilter(plan.tableMeta, plan.role, plan.viewer, 'read', { dialect: plan.dialect });
    return {
        table: named,
        tableMeta: plan.tableMeta,
        accessFilter,
        dialect: plan.dialect,
        query: plan.query,
        columns: appTableColumns(plan.tableMeta),
    };
}

/** For an AI step: the table as the step's viewer and role read it. */
export async function appTableTarget(app: AppRow, model: Model, table: TableDef, who: { viewer: Obj; role: string | null }, given: Partial<TargetDeps> = {}): Promise<LookupTarget> {
    const d = { ...defaultDeps(), ...given };
    const id = String(table.id ?? table.key ?? '');
    return targetOf(app, table, who, { id, name: nameOf(table, 'Table') }, d);
}

/** The app the person asking may open, with the person's role in it, or a TableTargetError. */
async function openAppFor(appId: string, asker: Asker, d: TargetDeps): Promise<{ app: AppRow; model: Model; role: string }> {
    if (asker.identityError) throw new TableTargetError('app_table_unavailable', `Could not check who is asking (${asker.identityError}).`);
    const app = await d.getApp(appId);
    if (!app) throw new TableTargetError('app_table_forbidden', FORBIDDEN);
    const orgIds = [...(asker.orgIds || [])].filter(Boolean);
    const groups = Array.isArray(asker.userGroups) ? asker.userGroups : [];
    if (!(await d.appStudioUsable(asker.userId, asker.homeOrgId || app.organizationId || null))) throw new TableTargetError('app_table_forbidden', FORBIDDEN);
    if (!(await d.canReadApp(app, asker.userId, groups, orgIds))) throw new TableTargetError('app_table_forbidden', FORBIDDEN);
    const model = await d.getModel(app);
    if (!model) throw new TableTargetError('app_table_not_found', 'That app has no tables.');
    const role = await d.resolveRole(app, asker.userId, model, { userGroups: groups });
    if (!role) throw new TableTargetError('app_table_forbidden', FORBIDDEN);
    return { app, model, role };
}

/**
 * For a chat agent: the table as the person asking may read it, checked again on
 * every call (see the header). `orgId` is the app's organisation, whose privacy
 * policy applies to the rows.
 */
export async function appTableTargetForAsker(appId: string, tableId: string, asker: Asker, given: Partial<TargetDeps> = {}): Promise<{ table: { id: string; name: string; description: string }; target: LookupTarget; orgId: string | null }> {
    const d = { ...defaultDeps(), ...given };
    const { app, model, role } = await openAppFor(appId, asker, d);
    const table = findTable(model, tableId);
    if (!table) throw new TableTargetError('app_table_not_found', 'That table is not in the app any more.');
    const viewer = await d.withViewerAttributes({ id: asker.userId, role, organizationId: asker.homeOrgId || null }, model);
    const id = `${appId}/${tableId}`;
    const name = `${nameOf(app, 'App')} › ${nameOf(table, 'Table')}`;
    const description = typeof table.description === 'string' ? table.description.slice(0, 200) : '';
    const target = await targetOf(app, table, { viewer, role }, { id, name }, d);
    return { table: { id, name, description }, target, orgId: app.organizationId || null };
}
