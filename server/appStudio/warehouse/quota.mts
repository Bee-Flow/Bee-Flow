/**
 * The one quota function over the whole schema of an app (`app_<id>`), and the warehouse's caps.
 *
 * `schemaUsage` lists every table of the schema with its size and says which family it counts
 * in: the ordinary app tables (no layer) count in STUDIO_APP_MAX_* (studioAppQuota.js), the
 * warehouse (raw tables, later model tables, and every `_bf_*` table, restore points
 * `_bf_removed_<tableId>` and seed copies `_bf_seed_<tableId>` included) in STUDIO_WH_MAX_*.
 * STUDIO_APP_MAX_ROWS_PER_APP counts no warehouse table.
 *
 * The warehouse caps (0 = no limit), each refused with a sentence that names its env value:
 *   STUDIO_WH_MAX_ROWS_PER_TABLE     rows of one raw table (50 million)
 *   STUDIO_WH_MAX_DB_BYTES           warehouse bytes of one app (50 GiB)
 *   STUDIO_WH_MAX_DB_BYTES_PER_ORG   warehouse bytes of all apps of an organisation (200 GiB),
 *                                    plus what other parts register (`registerOrgUsagePart`:
 *                                    the twin schema of an app's test environment, later)
 * A load run asks before every chunk (bulkWriteGuard.mts) and stops with the sentence.
 */

import { createRequire } from 'node:module';

import { isLayerTable } from '../../core/dataEngine/dataModel/warehouseWords.mts';

const nodeRequire = createRequire(import.meta.url);
const { envInt } = nodeRequire('../../utils/envNumber.mts') as { envInt: (name: string, dflt: number, o?: { min?: number }) => number };
const { fallback } = nodeRequire('../../utils/bestEffort') as { fallback: <T>(where: string, e: unknown, v: T) => T };

type Obj = Record<string, unknown>;
const GIB = 1024 * 1024 * 1024;

export function warehouseLimits() {
    return {
        maxRowsPerTable: envInt('STUDIO_WH_MAX_ROWS_PER_TABLE', 50_000_000, { min: 0 }),
        maxDbBytes: envInt('STUDIO_WH_MAX_DB_BYTES', 50 * GIB, { min: 0 }),
        maxDbBytesPerOrg: envInt('STUDIO_WH_MAX_DB_BYTES_PER_ORG', 200 * GIB, { min: 0 }),
    };
}

export type Family = 'app' | 'warehouse';
export type SchemaUsage = { tables: Array<{ name: string; bytes: number; family: Family }>; appBytes: number; warehouseBytes: number };

/** The family a table of the schema counts in. */
export function familyOf(name: string, model: unknown): Family {
    if (name.startsWith('_bf_')) return 'warehouse';
    const tables = model && typeof model === 'object' && Array.isArray((model as Obj).tables) ? (model as Obj).tables as unknown[] : [];
    return tables.some((t) => isLayerTable(t) && (t as Obj).key === name) ? 'warehouse' : 'app';
}

const TABLES_SQL = `SELECT c.relname AS name, pg_total_relation_size(c.oid) AS bytes FROM pg_catalog.pg_class c
     WHERE c.relnamespace = (SELECT n.oid FROM pg_catalog.pg_namespace n WHERE n.nspname = current_schema()) AND c.relkind IN ('r', 'p')`;

export type QuotaDeps = {
    /** A read on the app's own schema (the engine's query). */
    query: (ownerId: string, appId: string, sql: string, params?: unknown[]) => Promise<{ rows: Obj[] }>;
    getModel: (appId: string, ownerId: string) => Promise<unknown>;
    /** The warehouse bytes of the other apps of the organisation (the stored figure). */
    orgWarehouseBytes: (orgId: string, exceptAppId: string) => Promise<number>;
    /** Store this app's warehouse bytes (what the organisation sum reads). */
    storeAppBytes: (appId: string, orgId: string | null, bytes: number) => Promise<void>;
};

function realDeps(): QuotaDeps {
    const dbRun = () => (nodeRequire('../../db') as { run: (s: string, p?: unknown[]) => Promise<{ rows: Obj[] }> }).run;
    return {
        query: (ownerId, appId, sql, params = []) => (nodeRequire('../../stores/studioAppDbStore') as { query: QuotaDeps['query'] }).query(ownerId, appId, sql, params),
        getModel: async (appId, ownerId) => {
            const meta = await (nodeRequire('../../stores/studioAppDataStore') as { getDataModel: (a: string, o: string) => Promise<{ model?: unknown } | null> }).getDataModel(appId, ownerId);
            return meta?.model ?? null;
        },
        orgWarehouseBytes: async (orgId, exceptAppId) => {
            const { rows } = await dbRun()('SELECT COALESCE(SUM(bytes), 0)::bigint AS b FROM studio_app_wh_usage WHERE org_id = $1 AND app_id <> $2', [orgId, exceptAppId]);
            return Number(rows[0]?.b) || 0;
        },
        storeAppBytes: async (appId, orgId, bytes) => {
            await dbRun()(
                `INSERT INTO studio_app_wh_usage (app_id, org_id, bytes, updated_at) VALUES ($1, $2, $3, NOW())
                 ON CONFLICT (app_id) DO UPDATE SET org_id = EXCLUDED.org_id, bytes = EXCLUDED.bytes, updated_at = NOW()`,
                [appId, orgId, bytes],
            );
        },
    };
}

/** Every table of the app's schema, its size and family. */
export async function schemaUsage(app: { id: string; userId: string }, model: unknown, deps: Pick<QuotaDeps, 'query'> = realDeps()): Promise<SchemaUsage> {
    const { rows } = await deps.query(app.userId, app.id, TABLES_SQL, []);
    const tables = rows.map((r) => ({ name: String(r.name), bytes: Number(r.bytes) || 0, family: familyOf(String(r.name), model) }));
    const sum = (f: Family) => tables.filter((t) => t.family === f).reduce((s, t) => s + t.bytes, 0);
    return { tables, appBytes: sum('app'), warehouseBytes: sum('warehouse') };
}

type OrgPart = (orgId: string) => Promise<number>;
const orgParts = new Map<string, OrgPart>();

/** Another part's bytes that count in an organisation's warehouse cap (the twin schema of a test environment). */
export function registerOrgUsagePart(name: string, bytesOf: OrgPart): void {
    orgParts.set(name, bytesOf);
}

export class WarehouseQuotaError extends Error {
    status = 409;
    code = 'warehouse_quota_exceeded';
    env: string;
    limit: number;
    used: number;
    constructor(message: string, env: string, limit: number, used: number) {
        super(message);
        this.env = env; this.limit = limit; this.used = used;
    }
}

const over = (used: number, cap: number) => cap > 0 && used > cap;

/** Throws when writing `adding` more rows into a raw table that holds `current` passes the cap. */
export function assertRawRows(current: number, adding: number): void {
    const cap = warehouseLimits().maxRowsPerTable;
    if (over(current + adding, cap)) {
        throw new WarehouseQuotaError(
            `The raw table would hold ${current + adding} rows, and the limit is ${cap} rows per table (STUDIO_WH_MAX_ROWS_PER_TABLE). The load stopped; the rows loaded before this stay.`,
            'STUDIO_WH_MAX_ROWS_PER_TABLE', cap, current,
        );
    }
}

/**
 * Throws when the app's warehouse, or its organisation's, is at its byte cap. Stores the app's
 * warehouse bytes for the organisation sum on the way. Answers the usage it measured.
 */
export async function assertWarehouseBytes(app: { id: string; userId: string; organizationId?: string | null }, model: unknown, deps: QuotaDeps = realDeps()): Promise<SchemaUsage> {
    const usage = await schemaUsage(app, model, deps);
    const limits = warehouseLimits();
    const orgId = app.organizationId || null;
    await deps.storeAppBytes(app.id, orgId, usage.warehouseBytes);
    if (limits.maxDbBytes > 0 && usage.warehouseBytes >= limits.maxDbBytes) {
        throw new WarehouseQuotaError(
            `The warehouse of this app holds ${usage.warehouseBytes} bytes, and the limit is ${limits.maxDbBytes} bytes per app (STUDIO_WH_MAX_DB_BYTES). The load stopped; the rows loaded before this stay.`,
            'STUDIO_WH_MAX_DB_BYTES', limits.maxDbBytes, usage.warehouseBytes,
        );
    }
    if (orgId && limits.maxDbBytesPerOrg > 0) {
        let orgBytes = usage.warehouseBytes + await deps.orgWarehouseBytes(orgId, app.id);
        for (const part of orgParts.values()) orgBytes += await part(orgId);
        if (orgBytes >= limits.maxDbBytesPerOrg) {
            throw new WarehouseQuotaError(
                `The warehouses of this organisation hold ${orgBytes} bytes, and the limit is ${limits.maxDbBytesPerOrg} bytes per organisation (STUDIO_WH_MAX_DB_BYTES_PER_ORG). The load stopped; the rows loaded before this stay.`,
                'STUDIO_WH_MAX_DB_BYTES_PER_ORG', limits.maxDbBytesPerOrg, orgBytes,
            );
        }
    }
    return usage;
}

/** The warehouse bytes of an app's schema (0 when it has none, or when the schema cannot be read). */
export async function warehouseBytesOf(app: { id: string; userId: string }, deps: Pick<QuotaDeps, 'query' | 'getModel'> = realDeps()): Promise<number> {
    try {
        const model = await deps.getModel(app.id, app.userId);
        return (await schemaUsage(app, model, deps)).warehouseBytes;
    } catch (e) {
        return fallback('appStudio/warehouse/quota:warehouseBytesOf', e, 0);
    }
}

/** The keys of the warehouse tables of an app's model (the row counts STUDIO_APP_MAX_ROWS_PER_APP leaves out). */
export async function warehouseTableKeys(app: { id: string; userId: string }, deps: Pick<QuotaDeps, 'getModel'> = realDeps()): Promise<Set<string>> {
    try {
        const model = await deps.getModel(app.id, app.userId);
        const tables = model && typeof model === 'object' && Array.isArray((model as Obj).tables) ? (model as Obj).tables as unknown[] : [];
        return new Set(tables.filter(isLayerTable).map((t) => String((t as Obj).key)));
    } catch (e) {
        return fallback('appStudio/warehouse/quota:warehouseTableKeys', e, new Set<string>());
    }
}
