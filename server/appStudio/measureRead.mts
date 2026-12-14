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
 *
 * THE QUESTION LOG. Every read, a cached one too, is counted under the shape it asks of each model
 * table, with its time and whether it was stopped (warehouse/questionLog.mts): no value, no viewer.
 *
 * SUMMARY TABLES. A query a summary table of its fact table can answer, as the same numbers, reads the
 * summary (core/dataEngine/measures/summaryChoice.mts); the answer names it (`answeredFrom`) and so does
 * the question log. A summary is used only when it was built from the data version the fact table has
 * now (its refresh records that version, warehouse/summaryFreshness.mts); one that is behind is not, the
 * fact table answers and the log counts the read as `behind`.
 */

import { createRequire } from 'node:module';
import crypto from 'node:crypto';

import { applyContext } from '../core/dataEngine/measures/measureContext.mts';
import { compileMeasureQuery, MeasureQueryError, type MeasureQuery, type CompiledMeasureQuery } from '../core/dataEngine/measures/measureCompiler.mts';
import { measureLimit } from '../core/dataEngine/measures/measureLimits.mts';
import { findTable, type Model, type Table } from '../core/dataEngine/measures/measurePaths.mts';
import { assertPgEngine } from './engineGate.mts';
import { measureCacheStore, type MeasureCacheStore } from '../stores/studioAppData/measureCache.mts';
import { calendarOf, calendarStamp, todayIn, CALENDAR_STAMP_SQL } from '../core/dataEngine/measures/calendarTable.mts';
import { namedSplitColumns } from './measureColumnNames.mts';
import { queueCalendarBuild, type QueueCalendar } from './dataModel/measureCalendarSave.mts';
import { recordQuestion, type QuestionRecord } from './warehouse/questionLog.mts';
import { measureShapes } from './warehouse/questionShape.mts';
import { answeredFromOf, chooseSummary } from '../core/dataEngine/measures/summaryChoice.mts';
import { isSummaryFresh } from './warehouse/summaryFreshness.mts';
import { isQueryTimeout } from '../core/dataEngine/queryTimeout.mts';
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
    /** The filters of the screen's context this query could not follow (by name): the visual says it is not filtered by them. */
    contextSkipped?: string[];
    /** The summary table that answered in place of the fact table (summaryChoice.mts); absent: the fact table did. */
    answeredFrom?: ReturnType<typeof answeredFromOf>;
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
    /** Count a question that ran or a cached answer (warehouse/questionLog.mts); absent: not counted. */
    logQuestion?(rec: QuestionRecord): void;
};

export function realDeps(): MeasureReadDeps {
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
        logQuestion: recordQuestion,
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

/**
 * The screen's filters joined to the query's own: what they stand for is in the statement and its
 * parameters, so in the cache key. `contextSkipped` is set only for a query that had a context.
 */
async function withReportContext(ctx: MeasureReadCtx, asked: MeasureQuery, who: { role: string | null; viewer: Record<string, unknown> }, deps: MeasureReadDeps) {
    const zone = await deps.timeZone(ctx.app);
    const { query, skipped } = applyContext(ctx.model, asked, who, { zone, today: todayIn(zone ?? calendarOf(ctx.model)?.timeZone, deps.now()) });
    const hasContext = (asked as { context?: unknown }).context !== undefined && (asked as { context?: unknown }).context !== null;
    return { query, zone, contextSkipped: hasContext ? { contextSkipped: skipped } : {} };
}

/**
 * Counts the question in the question log under the shape it asks of each model table (no value, no
 * viewer: warehouse/questionShape.mts). Never fails the read.
 */
function questionCounter(ctx: MeasureReadCtx, query: MeasureQuery, deps: MeasureReadDeps, source: Source): (ms: number, o: { cached?: boolean; stopped?: boolean }) => void {
    return (ms, o) => {
        if (!deps.logQuestion) return;
        try {
            for (const shape of measureShapes(ctx.model, query)) {
                deps.logQuestion({
                    appId: ctx.app.id, orgId: ctx.orgId ?? ctx.app.organizationId ?? null, shape, ms, cached: o.cached === true, stopped: o.stopped === true,
                    ...(source.summary ? { summary: String(source.summary.table.id) } : {}), ...(source.behind ? { behind: true } : {}),
                });
            }
        } catch (err) { bestEffort('appStudio/measureRead:questionLog', err); }
    };
}

/** The statement a read runs: the fact table's, or a summary's that gives the same answer (the header). */
type Source = { compiled: CompiledMeasureQuery; model: unknown; summary: Extract<ReturnType<typeof chooseSummary>, { model: unknown }>['summary'] | null; behind: boolean };

const sameAnswerShape = (a: CompiledMeasureQuery, b: CompiledMeasureQuery): boolean => JSON.stringify([a.columns, a.omitted, a.limit]) === JSON.stringify([b.columns, b.omitted, b.limit]);

/** The fact table's statement, or the summary's when one answers and is fresh; a summary that fails to compile is passed over. */
function sourceOf(ctx: MeasureReadCtx, query: MeasureQuery, who: { role: string | null; viewer: Record<string, unknown> }, base: CompiledMeasureQuery, versions: Record<string, unknown>): Source {
    const fromBase: Source = { compiled: base, model: ctx.model, summary: null, behind: false };
    try {
        const choice = chooseSummary(ctx.model, query, who, { fresh: (s) => isSummaryFresh(versions, s) });
        if ('fallback' in choice) {
            if (choice.fallback === 'stale') log().debug(`[measures] app ${ctx.app.id}: the summary ${String(choice.summary?.table.id)} is behind its table; the table answers`);
            return { ...fromBase, behind: choice.fallback === 'stale' };
        }
        const compiled = compileMeasureQuery(choice.model, choice.query as MeasureQuery, who);
        return compiled.sql && sameAnswerShape(compiled, base) ? { compiled, model: choice.model, summary: choice.summary, behind: false } : fromBase;
    } catch (err) {
        bestEffort('appStudio/measureRead:summary', err);
        return fromBase;
    }
}
const log = () => nodeRequire('../telemetry/log.js') as { debug: (...a: unknown[]) => void };

/** Keep an answer in the cache; a cache that cannot keep it never fails the read. */
async function keepAnswer(deps: MeasureReadDeps, key: ReturnType<typeof cacheKeyOf>, versionKey: string, result: { rows: Record<string, unknown>[]; truncated: boolean }): Promise<void> {
    if (!deps.cache) return;
    try {
        await deps.cache.put(key, versionKey, result, { maxBytes: measureLimit('cacheBytesPerApp'), maxAgeSeconds: measureLimit('cacheSeconds') });
    } catch (err) { bestEffort('appStudio/measureRead:cache', err); }
}

/** The rows of the statement, counted in the question log; its failure as the refusal a person reads. */
async function runStatement(ctx: MeasureReadCtx, compiled: CompiledMeasureQuery, deps: MeasureReadDeps, counted: ReturnType<typeof questionCounter>): Promise<Record<string, unknown>[]> {
    const started = performance.now();
    const { rows } = await deps.query(ctx.ownerScope, ctx.app.id, compiled.sql, compiled.params, { kind: 'measure' }).catch(async (err: unknown) => {
        if (isQueryTimeout(err)) counted(performance.now() - started, { stopped: true });
        // The calendar table is not built yet (a new calendar, an app moved here): build it, and say so.
        if (compiled.calendar && errorCode(err) === '42P01') throw await calendarBuilding(ctx, deps);
        // A value the database cannot compute with (the save and the compiler refuse what they can
        // see): a refusal with a fixed sentence, never the database's own text, which quotes values.
        throw isDataError(err) ? new MeasureQueryError('a measure of this query does not compute over the values of its fields; check the types of the fields it reads') : err;
    });
    counted(performance.now() - started, {});
    return rows;
}

/** Run a measure query for the viewer in `ctx`. Throws MeasureQueryError (422) and engine_pg_required (409). */
export async function runMeasureRead(ctx: MeasureReadCtx, asked: MeasureQuery, opts: { refresh?: boolean; deps?: MeasureReadDeps } = {}): Promise<MeasureAnswer> {
    const deps = opts.deps ?? realDeps();
    await deps.assertEngine(ctx.app);
    const who = { role: ctx.role ?? null, viewer: ctx.viewer ?? {} };
    const { query, contextSkipped, zone } = await withReportContext(ctx, asked, who, deps);
    const factCompiled = compileMeasureQuery(ctx.model, query, who);
    // The split columns named by their fields, for a table's headers (measureColumnNames.mts); the key stays as it is.
    const base = { columns: namedSplitColumns(ctx.model, query, factCompiled.columns), omitted: factCompiled.omitted };
    if (!factCompiled.sql) return { ...base, rows: [], truncated: false, cached: false, asOf: deps.now().toISOString(), ...contextSkipped };

    // A cached answer too rests on the table: checked before the cache, so no answer of another calendar is served.
    if (factCompiled.calendar) await assertCalendarCurrent(ctx, deps);
    const versions = await deps.dataVersions(ctx.app);
    const source = sourceOf(ctx, query, who, factCompiled, versions);
    const compiled = source.compiled;
    const answeredFrom = source.summary ? { answeredFrom: answeredFromOf(source.summary) } : {};
    const key = cacheKeyOf({ ...ctx, model: source.model }, compiled, who, zone);
    const versionKey = versionKeyOf(versions, compiled.tablesRead);
    const counted = questionCounter(ctx, query, deps, source);
    if (deps.cache && !opts.refresh) {
        const hit = await deps.cache.get(key, versionKey, measureLimit('cacheSeconds'));
        if (hit && Array.isArray(hit.result.rows)) {
            counted(0, { cached: true });
            return { ...base, rows: hit.result.rows as Record<string, unknown>[], truncated: hit.result.truncated === true, cached: true, asOf: hit.computedAt ?? deps.now().toISOString(), ...contextSkipped, ...answeredFrom };
        }
    }

    const asOf = deps.now().toISOString();
    const rows = await runStatement(ctx, compiled, deps, counted);
    const truncated = rows.length > compiled.limit;
    const kept = truncated ? rows.slice(0, compiled.limit) : rows;
    await keepAnswer(deps, key, versionKey, { rows: kept, truncated });
    return { ...base, rows: kept, truncated, cached: false, asOf, ...contextSkipped, ...answeredFrom };
}
