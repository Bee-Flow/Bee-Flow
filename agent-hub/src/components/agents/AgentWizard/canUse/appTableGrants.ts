/**
 * appTableGrants: the App Studio tables an agent may read with `datatable_query`
 * (`config.tools.appTables`, keyed `"<appId>/<tableId>"`).
 *
 * The section has the shape of `config.tools.datatables` and the server reads it with the
 * same normaliser (server/core/agentRuntime/toolPolicy), so the reading side reuses
 * `datatableGrantsOf`: an unknown scope is `'own'`, unreadable columns are `[]`, and only the
 * first 25 count. On top of the grant, the person asking must be able to open the app, and
 * the row rules of their role in it apply, on every call
 * (server/appStudio/tableLookupTarget.mts).
 *
 * Pure: the cards and the picker draw what comes out.
 */
import { READ, datatableGrantsOf, type ReadState } from './canUseFacts';

type Scope = 'own' | 'all';

export interface AppTableGrant {
    id: string;
    appId: string;
    tableId: string;
    scope: Scope;
    columns: string[] | '*';
}

/** The names of the apps and of their tables, from `GET /api/studio-apps` and `GET /api/studio-apps/{id}/data/tables`. */
export interface AppTableNames {
    apps: Array<{ id?: unknown; name?: unknown }>;
    tables: Record<string, Array<{ id?: unknown; name?: unknown }> | null | undefined>;
}

export interface AppTableRow {
    id: string;
    appId: string;
    /** "App › Table", or null when either name could not be read. */
    name: string | null;
    scope: Scope;
    grantsNothing: boolean;
    readable: boolean;
}

/** What a table picked in the picker gets: every column, and every row the asker's role in the app may read. */
export const APP_TABLE_GRANT_DEFAULT = Object.freeze({ scope: 'all', columns: '*' });

type ToolsConfigLike = Record<string, unknown> | null | undefined;

function isPlainObject(v: unknown): v is Record<string, unknown> {
    return !!v && typeof v === 'object' && !Array.isArray(v);
}

/** The id the server reads: `"<appId>/<tableId>"`. */
export function appTableId(appId: string, tableId: string): string {
    return `${appId}/${tableId}`;
}

/** `[appId, tableId]` of a grant key, or null when it is not one (exactly one slash, not at an end). */
function splitId(id: string): [string, string] | null {
    const at = id.indexOf('/');
    if (at <= 0 || at === id.length - 1 || id.indexOf('/', at + 1) !== -1) return null;
    return [id.slice(0, at), id.slice(at + 1)];
}

/** The granted app tables in config order. Never throws: this runs in a render. */
export function appTableGrantsOf(toolsConfig?: unknown): { grants: AppTableGrant[]; truncated: number } {
    const section = isPlainObject(toolsConfig) ? toolsConfig.appTables : undefined;
    const { grants, truncated } = datatableGrantsOf({ datatables: section });
    const out: AppTableGrant[] = [];
    for (const g of grants) {
        const parts = splitId(g.id);
        if (parts) out.push({ id: g.id, appId: parts[0], tableId: parts[1], scope: g.scope, columns: g.columns });
    }
    return { grants: out, truncated };
}

function nameIn(list: Array<{ id?: unknown; name?: unknown }> | null | undefined, id: string): string | null {
    if (!Array.isArray(list)) return null;
    const row = list.find(r => r && r.id === id);
    return row && typeof row.name === 'string' && row.name ? row.name : null;
}

/**
 * The Knowledge card's rows of the app-table grants. A grant whose names could not be read
 * stays, without a name: filtering it out would deny the grant itself.
 */
export function appTableRows({ toolsConfig, names, state = READ.OK }: {
    toolsConfig?: unknown;
    names?: AppTableNames | null;
    state?: ReadState;
}): { rows: AppTableRow[]; truncated: number } {
    const { grants, truncated } = appTableGrantsOf(toolsConfig);
    const known = state === READ.OK && names ? names : null;
    const rows = grants.map((g) => {
        const app = known ? nameIn(known.apps, g.appId) : null;
        const table = known ? nameIn(known.tables[g.appId], g.tableId) : null;
        const readable = !!(app && table);
        return {
            id: g.id,
            appId: g.appId,
            name: readable ? `${app} › ${table}` : null,
            scope: g.scope,
            grantsNothing: Array.isArray(g.columns) && g.columns.length === 0,
            readable,
        };
    });
    return { rows, truncated };
}

/**
 * The tools config with exactly `tableIds` of `appId` granted. A table that was already granted
 * keeps its grant as it is; a new one gets APP_TABLE_GRANT_DEFAULT; one no longer picked is
 * removed. Other apps' tables and every other section stay untouched. An empty section is
 * dropped, so it does not count as a curated grant. Returns a new object.
 */
export function setAppTableGrants<T extends ToolsConfigLike>(toolsConfig: T, appId: string, tableIds: readonly string[]): Record<string, unknown> {
    const base: Record<string, unknown> = isPlainObject(toolsConfig) ? { ...toolsConfig } : {};
    const before = isPlainObject(base.appTables) ? base.appTables : {};
    const picked = new Set(tableIds.map(t => appTableId(appId, t)));
    const next: Record<string, unknown> = {};
    for (const [id, grant] of Object.entries(before)) {
        const parts = splitId(id);
        if (parts && parts[0] === appId && !picked.has(id)) continue;
        next[id] = grant;
    }
    for (const id of picked) if (!(id in next)) next[id] = { ...APP_TABLE_GRANT_DEFAULT };
    if (Object.keys(next).length) base.appTables = next;
    else delete base.appTables;
    return base;
}
