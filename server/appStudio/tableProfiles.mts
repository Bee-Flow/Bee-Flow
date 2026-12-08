/**
 * The column profile of an app table for the AI table lookup: when the cached one
 * (stores/studioAppData/tableProfiles.mts) may be used, when it is made again, and what
 * a reader who may not see every row gets instead.
 *
 *   profileSource(app, table)           the `profile` of a lookup target
 *                                       (core/dataEngine/tableLookupShape.mts LookupTarget),
 *                                       called with the target as the call reads it:
 *       - a reader who sees EVERY row (access filter `1=1`) gets the cached profile, read
 *         as the owner. It is fresh while the table's data version and fields are what it
 *         was computed from; a stale one is still answered (marked) and a new one is made
 *         in the background. Without one, `describe` computes it at once on a table of at
 *         most TABLE_LOOKUP_PROFILE_LIVE_ROWS rows, else starts it in the background.
 *       - any other reader never gets the cached profile (it counts rows they may not see):
 *         `describe` computes one under their own access filter on a small table only.
 *   refreshProfile(app, table)          computes and stores the profile now.
 *   noteTableChanged(app, tableKey)     a committed write changed the table: the profile is
 *                                       made again once the table is quiet (large tables and
 *                                       tables that already have one), so it is ready before
 *                                       the next tool description instead of at the first describe.
 *
 * A background profile runs at most once at a time per table in this process, and not
 * again within TABLE_LOOKUP_PROFILE_REFRESH_SECONDS of the last start.
 */

import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
import type { LookupTableMeta, LookupTarget, ProfileAnswer, ProfileView, TableProfile } from '../core/dataEngine/tableLookupShape.mts';
import type { TableProfileStore } from '../stores/studioAppData/tableProfiles.mts';
import { envInt } from '../utils/envNumber.mts';

const nodeRequire = createRequire(import.meta.url);
const core = nodeRequire('../core/dataEngine/tableLookup.mts') as typeof import('../core/dataEngine/tableLookup.mts');
const log = nodeRequire('../telemetry/log') as { warn: (...a: unknown[]) => void };

type Obj = Record<string, unknown>;
type AppRef = Obj & { id: string; userId: string };
type TableDef = LookupTableMeta & { id?: string; key?: string; source?: unknown };
type Query = (sql: string, params: unknown[]) => Promise<unknown>;

export type ProfileDeps = {
    store(): TableProfileStore;
    /** The table's data version and stored row count, as the app's bookkeeping has them. */
    tableState(app: AppRef, tableKey: string): Promise<{ dataVersion: number; rows: number }>;
    /** Runs SQL against the app's storage as its owner. */
    ownerQuery(app: AppRef): Query;
    /** The columns a profile covers (every field a lookup may offer). */
    columnsOf(table: TableDef): string[];
    /** The table of the app's data model with this key, or null. */
    tableDef(app: AppRef, tableKey: string): Promise<TableDef | null>;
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
        tableDef: async (app, tableKey) => {
            const store = nodeRequire('../stores/studioAppDataStore') as { getDataModel(appId: string, ownerId: string): Promise<{ model?: { tables?: unknown[] } } | null> };
            const meta = await store.getDataModel(app.id, app.userId);
            const tables = Array.isArray(meta?.model?.tables) ? meta.model.tables as TableDef[] : [];
            return tables.find((t) => t && t.key === tableKey) || null;
        },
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

/** Seconds of quiet after a write before the profile is made again: TABLE_LOOKUP_PROFILE_QUIET_SECONDS, 0 = not after writes. */
function quietSeconds(): number {
    return envInt('TABLE_LOOKUP_PROFILE_QUIET_SECONDS', 30, { min: 0 });
}

type Pending = { timer: ReturnType<typeof setTimeout>; first: number };
const pending = new Map<string, Pending>();

/**
 * After the quiet period: the table's profile is made again when one is kept already (it stays
 * current) or the table is too large to profile at the first describe (its first tool
 * description then has values). A small table without one gets it at its first describe.
 */
async function refreshAfterWrites(app: AppRef, tableKey: string, d: ProfileDeps): Promise<void> {
    const table = await d.tableDef(app, tableKey);
    if (!table || (table.source !== undefined && table.source !== null)) return;
    const [stored, state] = await Promise.all([d.store().get(app.id, String(table.id ?? table.key)), d.tableState(app, tableKey)]);
    if (!stored && state.rows <= core.profileLiveRows()) return;
    await scheduleRefresh(app, table, d);
}

/**
 * A committed write changed the table's rows (actionExecutor/bookkeeping.mts bumpVersion: record
 * writes, imports, a derive backfill page). The profile is made again once the table has been
 * quiet for TABLE_LOOKUP_PROFILE_QUIET_SECONDS, and at the latest TABLE_LOOKUP_PROFILE_REFRESH_SECONDS
 * after the first write (a table written without pause still gets one), within the limits of
 * scheduleRefresh. Cheap and synchronous; never throws.
 */
export function noteTableChanged(app: AppRef, tableKey: string, given: Partial<ProfileDeps> & { quietMs?: number } = {}): void {
    const quietMs = given.quietMs ?? quietSeconds() * 1000;
    if (!(quietMs > 0) || !app || !app.id || !tableKey) return;
    const key = `${app.id}/${tableKey}`;
    const now = (given.now || Date.now)();
    const was = pending.get(key);
    if (was) clearTimeout(was.timer);
    const first = was ? was.first : now;
    const latest = first + Math.max(refreshSeconds() * 1000, quietMs);
    const delay = Math.max(0, Math.min(quietMs, latest - now));
    const timer = setTimeout(() => {
        pending.delete(key);
        refreshAfterWrites(app, tableKey, { ...defaultDeps(), ...given })
            .catch((e: unknown) => { log.warn(`[TableProfiles] profile after writes to ${key} failed: ${String((e as Error)?.message || e).slice(0, 200)}`); });
    }, delay);
    timer.unref?.();
    pending.set(key, { timer, first });
}

/** For tests: the tables waiting for a profile after writes ("<appId>/<tableKey>"). */
export function _pendingKeys(): string[] {
    return [...pending.keys()];
}

/** For tests: forget what ran and what waits. */
export function _resetSchedule(): void {
    running.clear();
    lastStart.clear();
    for (const p of pending.values()) clearTimeout(p.timer);
    pending.clear();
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

/**
 * The `profile` of a lookup target over an app table with its own storage (see the header).
 * Every call decides by the `view` it is handed (the target as that call reads it), never by
 * the target the source was made for: a grant that narrowed a copy of the target to its own
 * rows reads under that narrower filter.
 */
export function profileSource(app: AppRef, table: TableDef, given: Partial<ProfileDeps> = {}): NonNullable<LookupTarget['profile']> {
    const d = { ...defaultDeps(), ...given };
    return async (mode, view: ProfileView) => {
        if (readsEveryRow(view.accessFilter)) return cachedAnswer(app, table, mode, d);
        if (mode === 'cached') return { profile: null };
        return core.liveProfile(view, core.usableColumns(view));
    };
}
