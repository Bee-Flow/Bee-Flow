/**
 * The column profile of an app table for the AI table lookup: when the cached one
 * (stores/studioAppData/tableProfiles.mts) may be used, when it is made again, and what
 * a reader who may not see every row gets instead.
 *
 *   profileSource(app, table, target)   the `profile` of a lookup target
 *                                       (core/dataEngine/tableLookupShape.mts LookupTarget):
 *       - a reader who sees EVERY row (access filter `1=1`) gets the cached profile, read
 *         as the owner. It is fresh while the table's data version and fields are what it
 *         was computed from; a stale one is still answered (marked) and a new one is made
 *         in the background. Without one, `describe` computes it at once on a table of at
 *         most TABLE_LOOKUP_PROFILE_LIVE_ROWS rows, else starts it in the background.
 *       - any other reader never gets the cached profile (it counts rows they may not see):
 *         `describe` computes one under their own access filter on a small table only.
 *   refreshProfile(app, table)          computes and stores the profile now.
 *
 * A background profile runs at most once at a time per table in this process, and not
 * again within TABLE_LOOKUP_PROFILE_REFRESH_SECONDS of the last start.
 */

import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
import type { LookupTableMeta, LookupTarget, ProfileAnswer, TableProfile } from '../core/dataEngine/tableLookupShape.mts';
import type { TableProfileStore } from '../stores/studioAppData/tableProfiles.mts';
import { envInt } from '../utils/envNumber.mts';

const nodeRequire = createRequire(import.meta.url);
const core = nodeRequire('../core/dataEngine/tableLookup.mts') as typeof import('../core/dataEngine/tableLookup.mts');
const log = nodeRequire('../telemetry/log') as { warn: (...a: unknown[]) => void };

type Obj = Record<string, unknown>;
type AppRef = Obj & { id: string; userId: string };
type TableDef = LookupTableMeta & { id?: string; key?: string };
type Query = (sql: string, params: unknown[]) => Promise<unknown>;

export type ProfileDeps = {
    store(): TableProfileStore;
    /** The table's data version and stored row count, as the app's bookkeeping has them. */
    tableState(app: AppRef, tableKey: string): Promise<{ dataVersion: number; rows: number }>;
    /** Runs SQL against the app's storage as its owner. */
    ownerQuery(app: AppRef): Query;
    /** The columns a profile covers (every field a lookup may offer). */
    columnsOf(table: TableDef): string[];
    now?: () => number;
};

const OWNER_ACCESS = (): { where: string; params: unknown[] } => (nodeRequire('../core/dataEngine/queryCompiler') as { OWNER_ACCESS: { where: string; params: unknown[] } }).OWNER_ACCESS;

function defaultDeps(): ProfileDeps {
    return {
        store: () => (nodeRequire('../stores/studioAppData/tableProfiles.mts') as typeof import('../stores/studioAppData/tableProfiles.mts')).tableProfileStore(),
        tableState: async (app, tableKey) => {
            const store = nodeRequire('../stores/studioAppDataStore') as { getDataModel(appId: string, ownerId: string): Promise<{ dataVersions?: Obj; rowCounts?: Obj } | null> };
            const meta = await store.getDataModel(app.id, app.userId);
            return { dataVersion: whole(meta?.dataVersions?.[tableKey]), rows: whole(meta?.rowCounts?.[tableKey]) };
        },
        ownerQuery: (app) => (sql, params) => (nodeRequire('../stores/studioAppDbStore') as { query: Query & ((o: string, a: string, s: string, p: unknown[]) => Promise<unknown>) })
            .query(app.userId, app.id, sql, params),
        // A file column holds a stored file's descriptor: nothing a lookup offers.
        columnsOf: (table) => (Array.isArray(table.fields) ? table.fields : []).filter((f) => typeof f.key === 'string' && f.type !== 'file').map((f) => f.key as string),
    };
}

const whole = (v: unknown): number => Math.max(0, Math.floor(Number(v)) || 0);

/** Seconds between two background profiles of one table: TABLE_LOOKUP_PROFILE_REFRESH_SECONDS, 0 = no wait. */
function refreshSeconds(): number {
    return envInt('TABLE_LOOKUP_PROFILE_REFRESH_SECONDS', 300, { min: 0 });
}

/** A signature of the fields a profile was computed over: a changed field makes it stale. */
export function modelSig(table: TableDef): string {
    const fields = (Array.isArray(table.fields) ? table.fields : []).map((f) => [f.key, f.type, f.computed ? JSON.stringify(f.computed) : '']);
    return createHash('sha256').update(JSON.stringify(fields)).digest('hex').slice(0, 16);
}

/** Whether an access filter lets its reader see every row. */
export function readsEveryRow(accessFilter: { where: string; params: unknown[] }): boolean {
    return typeof accessFilter.where === 'string' && accessFilter.where.trim() === '1=1' && (!Array.isArray(accessFilter.params) || accessFilter.params.length === 0);
}

const running = new Set<string>();
const lastStart = new Map<string, number>();
const keyOf = (app: AppRef, table: TableDef): string => `${app.id}/${String(table.id ?? table.key)}`;

/** Computes the table's profile as its owner and stores it. Throws what the reads throw. */
export async function refreshProfile(app: AppRef, table: TableDef, given: Partial<ProfileDeps> = {}): Promise<TableProfile> {
    const d = { ...defaultDeps(), ...given };
    const state = await d.tableState(app, String(table.key));
    const accessFilter = OWNER_ACCESS();
    const columns = core.usableColumns({ tableMeta: table, accessFilter, columns: d.columnsOf(table) });
    const profile = await core.computeProfile({ tableMeta: table, accessFilter, query: d.ownerQuery(app) }, columns);
    await d.store().put(app.id, String(table.id ?? table.key), { profile, dataVersion: state.dataVersion, modelSig: modelSig(table) });
    return profile;
}

/** Starts a profile in the background unless one runs or started too recently. Never throws. */
export function scheduleRefresh(app: AppRef, table: TableDef, given: Partial<ProfileDeps> = {}): Promise<void> | null {
    const key = keyOf(app, table);
    const now = (given.now || Date.now)();
    const last = lastStart.get(key);
    if (running.has(key) || (last !== undefined && now - last < refreshSeconds() * 1000)) return null;
    running.add(key);
    lastStart.set(key, now);
    return refreshProfile(app, table, given)
        .then(() => undefined, (e: unknown) => { log.warn(`[TableProfiles] profile of ${key} failed: ${String((e as Error)?.message || e).slice(0, 200)}`); })
        .finally(() => { running.delete(key); });
}

/** For tests: forget what ran. */
export function _resetSchedule(): void {
    running.clear();
    lastStart.clear();
}

async function cachedAnswer(app: AppRef, table: TableDef, mode: 'cached' | 'describe', d: ProfileDeps): Promise<ProfileAnswer> {
    const tableId = String(table.id ?? table.key);
    const [stored, state] = await Promise.all([d.store().get(app.id, tableId), d.tableState(app, String(table.key))]);
    const fresh = !!stored && stored.dataVersion === state.dataVersion && stored.modelSig === modelSig(table);
    if (fresh && stored) return { profile: stored.profile };
    if (stored) {
        void scheduleRefresh(app, table, d);
        return { profile: stored.profile, stale: true };
    }
    if (mode === 'describe' && state.rows <= core.profileLiveRows()) {
        return { profile: await refreshProfile(app, table, d) };
    }
    void scheduleRefresh(app, table, d);
    return { profile: null, ...(mode === 'describe' ? { note: 'A profile of this table is being made; ask describe again in a few minutes. Meanwhile distinct and find_values answer per column.' } : {}) };
}

/** The `profile` of a lookup target over an app table with its own storage (see the header). */
export function profileSource(app: AppRef, table: TableDef, target: Pick<LookupTarget, 'tableMeta' | 'accessFilter' | 'dialect' | 'query' | 'columns' | 'details'>, given: Partial<ProfileDeps> = {}): (mode: 'cached' | 'describe') => Promise<ProfileAnswer> {
    const d = { ...defaultDeps(), ...given };
    return async (mode) => {
        if (readsEveryRow(target.accessFilter)) return cachedAnswer(app, table, mode, d);
        if (mode === 'cached') return { profile: null };
        return core.liveProfile(target, core.usableColumns(target));
    };
}
