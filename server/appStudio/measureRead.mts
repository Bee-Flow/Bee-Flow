/**
 * The read of a measure query for one viewer: the engine gate, the compiler, the app's own
 * Postgres schema under the measure statement time-out, and a cache partitioned per viewer scope.
 *
 *   runMeasureRead(ctx, query, { refresh? }) → { rows, columns, omitted, truncated, cached, asOf }
 *
 * `asOf` is when the numbers were computed (a cached answer keeps its own time). `omitted` names
 * the measures asked for that this viewer may not see: they are left out of `columns` and `rows`.
 *
 * THE CACHE KEY. Three parts, as in datasetCache.js:
 *   - viewer scope: the role and the access predicate of every table the statement reads (with
 *     the columns hidden from the role). Two viewers share an answer only when they read exactly
 *     the same rows of every table;
 *   - query: a hash of the compiled statement and its parameters, which hold the measure
 *     definitions and the table descriptors as they compile today, so changing a measure or a
 *     table moves it;
 *   - versions: the data version of every table the statement reads, so any write to one of
 *     them makes the answer stale.
 * An answer older than STUDIO_MEASURE_CACHE_SECONDS is computed again; an app keeps at most
 * STUDIO_MEASURE_CACHE_MAX_BYTES_PER_APP of answers (the oldest go first).
 */

import { createRequire } from 'node:module';
import crypto from 'node:crypto';

import { compileMeasureQuery, MeasureQueryError, type MeasureQuery, type CompiledMeasureQuery } from '../core/dataEngine/measures/measureCompiler.mts';
import { measureLimit } from '../core/dataEngine/measures/measureLimits.mts';
import { findTable, type Model, type Table } from '../core/dataEngine/measures/measurePaths.mts';
import { assertPgEngine } from './engineGate.mts';
import { measureCacheStore, type MeasureCacheStore } from '../stores/studioAppData/measureCache.mts';
import { calendarOf, calendarStamp, CALENDAR_STAMP_SQL } from '../core/dataEngine/measures/calendarTable.mts';
import { namedSplitColumns } from './measureColumnNames.mts';
import { queueCalendarBuild, type QueueCalendar } from './dataModel/measureCalendarSave.mts';
// The data job that builds the calendar table registers itself with the queue's worker.
import './measureCalendar.mts';

const nodeRequire = createRequire(import.meta.url);
const { bestEffort } = nodeRequire('../utils/bestEffort') as { bestEffort(where: string, err: unknown): void };
const { stableStringify } = nodeRequire('../utils/stableJson') as { stableStringify(v: unknown): string };
const { computeViewerScopeKey } = nodeRequire('./datasetCache') as {
    computeViewerScopeKey(role: unknown, accessFilter: unknown, related?: Record<string, { accessFilter: unknown }> | null): string;
};
const rls = nodeRequire('./rlsGateway') as {
    canRead(table: Table, role: unknown): boolean;
    compileAccessFilter(table: Table, role: unknown, viewer: unknown, action: string, opts?: { dialect?: string }): unknown;
};

export type MeasureReadCtx = {
    model: unknown;
    role?: string | null;
    viewer?: Record<string, unknown>;
    app: { id: string; userId: string; organizationId?: string | null };
    ownerScope: string;
    /** The app's organisation, for a job this read queues (else `app.organizationId`). */
    orgId?: string | null;
};

export type MeasureAnswer = {
    rows: Record<string, unknown>[];
    columns: CompiledMeasureQuery['columns'];
    omitted: string[];
    truncated: boolean;
    cached: boolean;
    asOf: string;
};

type QueryFn = (ownerScope: string, appId: string, sql: string, params: unknown[], opts: { kind: string }) => Promise<{ rows: Record<string, unknown>[] }>;

export type MeasureReadDeps = {
    assertEngine(app: { id: string }): Promise<void>;
    query: QueryFn;
    dataVersions(app: { id: string; userId: string }): Promise<Record<string, unknown>>;
    cache: MeasureCacheStore | null;
    now(): Date;
    /** Queues the build of the calendar table (measureCalendar.mts). */
    queueCalendar: QueueCalendar;
    /**
     * The zone the app's transactions compute days in (stores/lib/appTimeZone.mts: the calendar's,
     * else the app's format), null for none. Part of the cache key: a day bucket is a day in it.
     */
    timeZone(app: { id: string }): Promise<string | null>;
};

function realDeps(): MeasureReadDeps {
    const db = nodeRequire('../stores/studioAppDbStore') as { query: QueryFn };
    const data = nodeRequire('../stores/studioAppDataStore') as { getDataModel(appId: string, userId: string): Promise<{ dataVersions?: Record<string, unknown> } | null> };
    return {
        assertEngine: async (app) => {
            try {
                await assertPgEngine(app);
            } catch (err) {
                // The engine refusal is the editor's notice, not a broken read: its status and code go to the client.
                if (err && (err as { code?: unknown }).code === 'engine_pg_required') (err as { safe?: boolean }).safe = true;
                throw err;
            }
        },
        query: (...args) => db.query(...args),
        dataVersions: async (app) => (await data.getDataModel(app.id, app.userId))?.dataVersions ?? {},
        cache: measureCacheStore(),
        now: () => new Date(),
        queueCalendar: queueCalendarBuild,
        timeZone: (app) => {
            const { readAppTimeZone } = nodeRequire('../stores/lib/appTimeZone.mts') as { readAppTimeZone(run: unknown, appId: string): Promise<string | null> };
            // As the transaction's own lookup: a failed read falls back to no zone, the session's.
            return readAppTimeZone((nodeRequire('../db') as { run: unknown }).run, app.id).catch((err: unknown) => {
                bestEffort('appStudio/measureRead:timeZone', err);
                return null;
            });
        },
    };
}

const sha256 = (text: string): string => crypto.createHash('sha256').update(text).digest('hex');

/** Postgres refusing a value or a type (class 22, or no operator or function for these types). */
const TYPE_ERRORS = new Set(['42883', '42804', '42846', '42725']);
function isDataError(err: unknown): boolean {
    const code = err && typeof err === 'object' ? (err as { code?: unknown }).code : null;
    return typeof code === 'string' && (code.startsWith('22') || TYPE_ERRORS.has(code));
}

const errorCode = (err: unknown): unknown => (err && typeof err === 'object' ? (err as { code?: unknown }).code : null);

/** Queues the build of the app's calendar table; the 409 a read answers meanwhile. */
async function calendarBuilding(ctx: MeasureReadCtx, deps: MeasureReadDeps): Promise<Error> {
    try {
        // The organisation counts the job in its cap (STUDIO_WH_JOBS_PER_ORG).
        await deps.queueCalendar({ appId: ctx.app.id, orgId: ctx.orgId ?? ctx.app.organizationId ?? null, trigger: 'measure_read' });
    } catch (err) { bestEffort('appStudio/measureRead:calendar', err); }
    return Object.assign(new Error('The app\'s calendar is being built; this report reads it in a moment.'), { status: 409, code: 'calendar_building', safe: true, expose: true });
}

/**
 * The calendar table must be built from the settings the model holds now: between a change of the
 * calendar and the end of its build, the old table would group by the old fiscal year or week while
 * the windows count with the new ones, and the answer would be cached under the new calendar. A
 * table with another stamp (or none) is built again, and the read answers 409 meanwhile.
 */
async function assertCalendarCurrent(ctx: MeasureReadCtx, deps: MeasureReadDeps): Promise<void> {
    const { rows } = await deps.query(ctx.ownerScope, ctx.app.id, CALENDAR_STAMP_SQL, [], { kind: 'measure' });
    if (rows.length && rows[0].stamp === calendarStamp(ctx.model)) return;
    throw await calendarBuilding(ctx, deps);
}

/** The viewer scope of a statement: the role and the predicate of every table it reads. */
export function measureViewerScopeKey(model: unknown, tablesRead: string[], role: unknown, viewer: unknown): string {
    const filterOf = (key: string): unknown => {
        const table = findTable(model as Model, key);
        if (!table || !rls.canRead(table, role)) return { where: '1=0', params: [] };
        return rls.compileAccessFilter(table, role, viewer, 'read', { dialect: 'pg' });
    };
    const [fact, ...rest] = tablesRead;
    const related = rest.length ? Object.fromEntries(rest.map((k) => [k, { accessFilter: filterOf(k) }])) : null;
    return computeViewerScopeKey(role, filterOf(fact), related);
}

/** The data versions of the tables a statement reads, as one text. */
export function versionKeyOf(versions: Record<string, unknown>, tablesRead: string[]): string {
    return tablesRead.map((k) => `${k}:${Math.max(0, Math.floor(Number(versions[k])) || 0)}`).join(',');
}

/**
 * The cache key of a compiled statement for this viewer (the header names its three parts). The
 * zone the statement runs in is part of the question: without a calendar it is the app's format
 * zone, and an answer of days counted in the old zone was served after that zone changed.
 */
export function cacheKeyOf(ctx: MeasureReadCtx, compiled: CompiledMeasureQuery, who: { role: string | null; viewer: Record<string, unknown> }, zone: string | null): { appId: string; queryHash: string; viewerScopeKey: string } {
    // The calendar is part of the question: its zone moves days, its fiscal month the fiscal periods.
    const calendar = calendarOf(ctx.model);
    return {
        appId: ctx.app.id,
        queryHash: sha256(`measures:v1:${stableStringify({ sql: compiled.sql, params: compiled.params, columns: compiled.columns, ...(calendar ? { calendar } : {}), ...(zone ? { zone } : {}) })}`),
        viewerScopeKey: measureViewerScopeKey(ctx.model, compiled.tablesRead, who.role, who.viewer),
    };
}

/** Run a measure query for the viewer in `ctx`. Throws MeasureQueryError (422) and engine_pg_required (409). */
export async function runMeasureRead(ctx: MeasureReadCtx, query: MeasureQuery, opts: { refresh?: boolean; deps?: MeasureReadDeps } = {}): Promise<MeasureAnswer> {
    const deps = opts.deps ?? realDeps();
    await deps.assertEngine(ctx.app);
    const who = { role: ctx.role ?? null, viewer: ctx.viewer ?? {} };
    const compiled = compileMeasureQuery(ctx.model, query, who);
    // The split columns named by their fields, for a table's headers (measureColumnNames.mts); the key stays as it is.
    const base = { columns: namedSplitColumns(ctx.model, query, compiled.columns), omitted: compiled.omitted };
    if (!compiled.sql) return { ...base, rows: [], truncated: false, cached: false, asOf: deps.now().toISOString() };

    // A cached answer too rests on the table: checked before the cache, so no answer of another calendar is served.
    if (compiled.calendar) await assertCalendarCurrent(ctx, deps);
    const key = cacheKeyOf(ctx, compiled, who, await deps.timeZone(ctx.app));
    const versionKey = versionKeyOf(await deps.dataVersions(ctx.app), compiled.tablesRead);
    if (deps.cache && !opts.refresh) {
        const hit = await deps.cache.get(key, versionKey, measureLimit('cacheSeconds'));
        if (hit && Array.isArray(hit.result.rows)) {
            return { ...base, rows: hit.result.rows as Record<string, unknown>[], truncated: hit.result.truncated === true, cached: true, asOf: hit.computedAt ?? deps.now().toISOString() };
        }
    }

    const asOf = deps.now().toISOString();
    const { rows } = await deps.query(ctx.ownerScope, ctx.app.id, compiled.sql, compiled.params, { kind: 'measure' }).catch(async (err: unknown) => {
        // The calendar table is not built yet (a new calendar, an app moved here): build it, and say so.
        if (compiled.calendar && errorCode(err) === '42P01') throw await calendarBuilding(ctx, deps);
        // A value the database cannot compute with (the save and the compiler refuse what they can
        // see): a refusal with a fixed sentence, never the database's own text, which quotes values.
        throw isDataError(err) ? new MeasureQueryError('a measure of this query does not compute over the values of its fields; check the types of the fields it reads') : err;
    });
    const truncated = rows.length > compiled.limit;
    const kept = truncated ? rows.slice(0, compiled.limit) : rows;
    if (deps.cache) {
        try {
            await deps.cache.put(key, versionKey, { rows: kept, truncated }, { maxBytes: measureLimit('cacheBytesPerApp'), maxAgeSeconds: measureLimit('cacheSeconds') });
        } catch (err) { bestEffort('appStudio/measureRead:cache', err); /* a cache that cannot keep an answer never fails the read */ }
    }
    return { ...base, rows: kept, truncated, cached: false, asOf };
}
