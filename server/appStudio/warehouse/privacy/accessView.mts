/**
 * Who reads what in an app, as one grid, and what one role or one named member would see. The
 * owner's alone; nothing here changes access.
 *
 *   grid     the app's tables (its own, its model tables and its loaded data) against its roles: per
 *            cell what the role reads, in the words of the runtime's own resolution (accessFilter.js
 *            resolveScope: all rows, own rows, none, and whether a row rule narrows it) and which
 *            columns are hidden from it (columnRights.mts). A cell is changed where it always was:
 *            a model table through its confirmed access save (modelAccess.mts setModelAccess), an
 *            app table through the data model save the row rules use. There is no second access model.
 *   view as  per table, how many rows a role or a member reads of how many there are, and which
 *            columns are hidden from them: COUNTS, computed by the read runner of every screen
 *            (dataReadRunner.js runInlineAggregate) under that role and viewer, with the same gate
 *            (rlsGateway.canRead) first. A member's role and viewer are resolved as a request of theirs
 *            resolves them (rlsGateway.resolveViewerRole, viewerAttributes.mts). Never a row value.
 *            Audited with the role and whether a person was named, never who.
 *
 * A role picked without a person has no id, address or groups: a table it reads "own rows" of, or
 * one whose rule compares with the person signed in, counts no row for it. The answer says so
 * (`personal: true` on such a table); picking a member shows that person's rows.
 */

import { createRequire } from 'node:module';

import { isModelTable, isRawTable } from '../../../core/dataEngine/dataModel/warehouseWords.mts';
import { isAssignableRole } from '../../../stores/studioAppData/roleAssignment.mts';
import { auditWarehouse } from '../audit.mts';

const nodeRequire = createRequire(import.meta.url);
const { HttpError } = nodeRequire('../../../core/http/errors') as { HttpError: new (status: number, code: string, message: string, details?: unknown) => Error };

type Obj = Record<string, unknown>;
const isObject = (v: unknown): v is Obj => v !== null && typeof v === 'object' && !Array.isArray(v);
const tablesOf = (m: unknown): Obj[] => (isObject(m) && Array.isArray(m.tables) ? m.tables.filter(isObject) : []);
const str = (v: unknown, dflt = ''): string => (typeof v === 'string' ? v : dflt);

type AccessModule = {
    resolveScope(table: unknown, role: string | null, action: string): unknown;
    canRead(table: unknown, role: string | null): boolean;
    rowFilterForAction(rule: unknown, action: string): unknown;
    columnRightsFor(table: unknown, role: string | null): { hidden: readonly string[] } | null;
};
const access = (): AccessModule => nodeRequire('../../../core/dataEngine/accessFilter.js') as AccessModule;

export type TableKind = 'app' | 'model' | 'raw';
export type Reads = 'all' | 'own' | 'none';

/** One cell of the grid: what a role reads of a table. */
export type GridCell = {
    reads: Reads;
    /** A row rule narrows what it reads; `ruleText` is the rule as written when it is one text. */
    rule: boolean; ruleText: string | null;
    /** The columns hidden from the role. */
    hidden: string[];
};

export type GridRow = { tableId: string; name: string; kind: TableKind; cells: Record<string, GridCell> };
export type AccessGrid = { roles: Array<{ key: string; name: string }>; tables: GridRow[] };

export type ViewApp = { id: string; userId: string; organizationId?: string | null };

/** The kind of a table as the grid shows it. */
export function kindOf(t: Obj): TableKind {
    if (isRawTable(t)) return 'raw';
    return isModelTable(t) ? 'model' : 'app';
}

/** The roles of the app a cell is shown for: every role but the owner (who reads everything). */
export function rolesOf(model: unknown): Array<{ key: string; name: string }> {
    const roles = isObject(model) && Array.isArray(model.roles) ? model.roles.filter(isObject) : [];
    return roles.filter((r) => isAssignableRole(r.key))
        .map((r) => ({ key: str(r.key), name: str(r.label) || str(r.name) || str(r.key) }));
}

/** What `role` reads of `table`, by the runtime's own resolution. */
export function cellOf(table: Obj, role: string): GridCell {
    const a = access();
    const scope = a.resolveScope(table, role, 'read');
    const reads: Reads = scope === 'all' || scope === 'own' ? scope : 'none';
    const rules = isObject(table.access) && isObject(table.access.rowFilters) ? table.access.rowFilters : {};
    const stored = Object.hasOwn(rules, role) ? rules[role] : null;
    const rule = reads !== 'none' && !!a.rowFilterForAction(stored, 'read');
    const ruleText = !rule ? null : typeof stored === 'string' ? stored : isObject(stored) && typeof stored.read === 'string' ? stored.read : null;
    const hidden = reads === 'none' ? [] : [...(a.columnRightsFor(table, role)?.hidden ?? [])];
    return { reads, rule, ruleText, hidden };
}

/** The grid of tables against roles. */
export function accessGrid(model: unknown): AccessGrid {
    const roles = rolesOf(model);
    const tables = tablesOf(model).filter((t) => typeof t.id === 'string').map((t) => ({
        tableId: str(t.id), name: str(t.name) || str(t.key), kind: kindOf(t),
        cells: Object.fromEntries(roles.map((r) => [r.key, cellOf(t, r.key)])),
    }));
    return { roles, tables };
}

// ── View as ─────────────────────────────────────────────────────────────────

export type ViewAsInput = { role?: string; userId?: string };

export type ViewAsTable = {
    tableId: string; name: string; kind: TableKind;
    /** The gate lets them read the table at all. */
    readable: boolean;
    /** Rows they read, and rows there are (the owner's count); null when it could not be counted here. */
    rows: number | null; total: number | null;
    hidden: string[];
    /** What they read depends on who they are ("own rows", or a rule on the person signed in). */
    personal: boolean;
    /** Why it was not counted: a table linked from elsewhere is counted where it lives. */
    note: 'linked' | 'count_failed' | null;
};

export type ViewAsAnswer = { role: string | null; member: boolean; tables: ViewAsTable[] };

type ReadCtx = { app: ViewApp; ownerScope: string; viewerId: string | null; model: unknown; role: string | null; viewer: Obj };

export interface ViewAsDeps {
    getModel(app: ViewApp): Promise<Obj | null>;
    /** The member's own role in the app (studio_app_members), or null for someone who is no member. */
    memberRole(appId: string, userId: string): Promise<string | null>;
    /** The role a request of this person resolves to (rlsGateway.resolveViewerRole). */
    resolveRole(app: ViewApp, userId: string, model: unknown, groups: string[]): Promise<string | null>;
    /** The person's account attributes (viewerAttributes.mts resolveViewerAttributes); null when unknown. */
    attributes(userId: string): Promise<{ email: string | null; groups: string[]; orgId: string | null } | null>;
    /** The viewer as a row rule sees it (viewerAttributes.mts withViewerAttributes). */
    withAttributes(viewer: Obj, model: unknown): Promise<Obj>;
    /** How many rows a read in `ctx` counts of `table` (dataReadRunner.js runInlineAggregate). */
    count(ctx: ReadCtx, table: Obj): Promise<number>;
    canRead(table: Obj, role: string | null): boolean;
    linked(table: Obj): boolean;
    audit: typeof auditWarehouse;
}

export function realViewAsDeps(): ViewAsDeps {
    const runner = () => nodeRequire('../../dataReadRunner') as { runInlineAggregate: (ctx: ReadCtx, t: Obj, d: Obj) => Promise<{ rows: Obj[] }> };
    const va = () => nodeRequire('../../viewerAttributes.mts') as typeof import('../../viewerAttributes.mts');
    return {
        getModel: async (app) => ((await (nodeRequire('../../../stores/studioAppDataStore') as { getDataModel: (a: string, o: string) => Promise<{ model?: Obj } | null> }).getDataModel(app.id, app.userId))?.model ?? null),
        memberRole: (appId, userId) => (nodeRequire('../../../stores/studioAppDataStore') as { getMemberRole: (a: string, u: string) => Promise<string | null> }).getMemberRole(appId, userId),
        resolveRole: (app, userId, model, groups) => (nodeRequire('../../rlsGateway') as { resolveViewerRole: (a: unknown, u: string, m: unknown, o: Obj) => Promise<string | null> }).resolveViewerRole(app, userId, model, { userGroups: groups }),
        attributes: (userId) => va().resolveViewerAttributes(userId),
        withAttributes: (viewer, model) => va().withViewerAttributes(viewer, model),
        count: async (ctx, table) => Number((await runner().runInlineAggregate(ctx, table, { aggregates: [{ fn: 'count', as: 'n' }] })).rows[0]?.n ?? 0),
        canRead: (table, role) => (nodeRequire('../../rlsGateway') as { canRead: (t: unknown, r: string | null) => boolean }).canRead(table, role),
        linked: (table) => (nodeRequire('../../datatableSource') as { isDatatableBacked: (t: unknown) => boolean }).isDatatableBacked(table),
        audit: auditWarehouse,
    };
}

/** True when a role's read of the table depends on who the person is. */
function dependsOnPerson(cell: GridCell): boolean {
    return cell.reads === 'own' || (cell.rule && (cell.ruleText === null || cell.ruleText.includes('viewer.')));
}

/** The role and the viewer the read runs with: a role as it is, or a member as their own request would be. */
async function viewerOf(app: ViewApp, model: Obj, input: ViewAsInput, deps: ViewAsDeps): Promise<{ role: string | null; viewerId: string | null; viewer: Obj }> {
    if (input.userId) {
        if (input.userId === app.userId) throw new HttpError(400, 'view_as_owner', 'You read everything of your own app; pick a colleague or a role.');
        if (!isAssignableRole(await deps.memberRole(app.id, input.userId))) throw new HttpError(404, 'member_not_found', 'That person is no member of this app.');
        const attrs = await deps.attributes(input.userId);
        const role = await deps.resolveRole(app, input.userId, model, attrs?.groups ?? []);
        const viewer = await deps.withAttributes({ id: input.userId, role, organizationId: attrs?.orgId ?? null }, model);
        return { role, viewerId: input.userId, viewer };
    }
    const role = str(input.role);
    if (!rolesOf(model).some((r) => r.key === role)) throw new HttpError(400, 'unknown_role', 'That is not a role of this app.');
    return { role, viewerId: null, viewer: { id: null, role, organizationId: null } };
}

async function countSafely(deps: ViewAsDeps, ctx: ReadCtx, t: Obj): Promise<number | null> {
    try {
        return await deps.count(ctx, t);
    } catch {
        return null;
    }
}

/** What a role or a member reads of each table: counts and hidden columns, owner-only, audited. */
export async function viewAs(app: ViewApp, input: ViewAsInput, userId: string, deps: ViewAsDeps = realViewAsDeps()): Promise<ViewAsAnswer> {
    const model = await deps.getModel(app);
    if (!model) throw new HttpError(404, 'no_data_model', 'This app has no data yet.');
    const who = await viewerOf(app, model, input, deps);
    const base = { app, ownerScope: app.userId, model };
    const asThem: ReadCtx = { ...base, viewerId: who.viewerId, role: who.role, viewer: who.viewer };
    const asOwner: ReadCtx = { ...base, viewerId: app.userId, role: 'owner', viewer: { id: app.userId, role: 'owner', organizationId: app.organizationId ?? null } };
    const tables: ViewAsTable[] = [];
    for (const t of tablesOf(model).filter((x) => typeof x.id === 'string')) {
        const row = { tableId: str(t.id), name: str(t.name) || str(t.key), kind: kindOf(t) };
        const readable = deps.canRead(t, who.role);
        const cell = who.role ? cellOf(t, who.role) : { reads: 'none' as Reads, rule: false, ruleText: null, hidden: [] };
        if (deps.linked(t)) { tables.push({ ...row, readable, rows: null, total: null, hidden: cell.hidden, personal: false, note: 'linked' }); continue; }
        const total = await countSafely(deps, asOwner, t);
        const rows = readable ? await countSafely(deps, asThem, t) : 0;
        const failed = total === null || rows === null;
        tables.push({ ...row, readable, rows, total, hidden: cell.hidden, personal: !input.userId && readable && dependsOnPerson(cell), note: failed ? 'count_failed' : null });
    }
    await deps.audit('studio_wh_view_as', { type: 'studio_app', id: app.id, orgId: app.organizationId ?? null }, userId, { role: who.role ?? 'none', member: !!input.userId, tables: tables.length });
    return { role: who.role, member: !!input.userId, tables };
}
