// @typecheck
/**
 * App Studio — the shared READ runner.
 *
 * One implementation of "run a read against an app's data", used by every surface that serves one:
 *
 *   routes/studioAppData.js    GET  /:id/data/tables/:tableId/records
 *                              POST /:id/data/query
 *                              POST /:id/data/batch          <- new
 *   routes/studioAppPublic.js  GET  /:token/data/tables/:tableId/records
 *                              POST /:token/data/query
 *                              POST /:token/data/batch       <- new
 *
 * WHY IT EXISTS. Batching adds a second door onto the same data, and the one
 * thing that must never differ between two doors is who may walk through. The
 * table lookup, the `canRead` gate, the compiled access filter and the
 * owner-scoped DB handle all live here exactly once, so a batched read cannot
 * drift from the single read it replaces. A table lookup copied into each
 * router would be one more place for the RLS gate beside it to be forgotten.
 *
 * WHAT STAYS IN THE ROUTERS. Everything about the REQUEST rather than the
 * read: session/visitor auth, app visibility, the rate limiters, the
 * `sys_org_members` platform dataset (an org directory, not app data), and
 * `kickStaleSync` (a response-time side effect the public surface deliberately
 * does not have).
 *
 * ERRORS. Every refusal is an Error carrying `status` + `safe: true`. `safe`
 * is what lets a router hand the message to the client verbatim: these strings
 * ('Table not found', 'Forbidden', ...) are the ones the routes already
 * answered with, and the flag is set in exactly one place (./readError.js), so
 * an internal message cannot ride out on it by accident.
 *
 * TWO KINDS OF TABLE. A model table either owns its rows itself (the kind that
 * always existed: the per-app database, `ctx.ownerScope` + `ctx.app.id`), or it
 * fetches them from a STUDIO DATATABLE (`table.source = {kind:'datatable', …}`).
 * That difference is made in ONE place — `readPlan` below — and nowhere else in
 * this file: every read after that compiles with the same access filter, the same
 * compiler and the same cursor handling. The permission decision for the second
 * kind is in ./datatableSource.js; that one is fundamentally different (the
 * datatable has its own ladder, outside the app) and therefore does not belong here.
 */

const queryCompiler = require('./queryCompiler');
const rlsGateway = require('./rlsGateway');
const datasetCache = require('./datasetCache');
const studioAppDbStore = require('../stores/studioAppDbStore');
const studioAppDataStore = require('../stores/studioAppDataStore');
const datatableSource = require('./datatableSource');
const measureDataset = require('./measureDataset.mts');
const { readError } = require('./readError');
const { recordListDescriptor, aggregateDescriptor } = require('../core/dataEngine/readDescriptor.mts');
const { queryWithComputed } = require('../core/dataEngine/computedRead.mts');
const { isQueryTimeout, QUERY_TIMEOUT } = require('../core/dataEngine/queryTimeout.mts');
const { relatedForAggregate } = require('../core/dataEngine/aggregateRelated.mts');
const { relationRead, finishRecords } = require('../core/dataEngine/relationRead.mts');
const { isLayerTable } = require('../core/dataEngine/dataModel/warehouseWords.mts');
const { timedRead } = require('./warehouse/questionLog.mts'); // a read of a model table counted under its shape, never a value
const { roleFor, viewerFor, measureCtx } = require('./layerReadRole.mts'); // a builder reads a layer under their own role
const log = require('../telemetry/log');
const { bestEffort } = require('../utils/bestEffort');

/**
 * A table reference is either an id (tbl_xxx) or a key (tasks) — authors write
 * both, and every caller has always accepted both.
 */
function findTable(model, ref) {
    if (ref === undefined || ref === null || ref === '') return null;
    const tables = Array.isArray(model && model.tables) ? model.tables : [];
    return tables.find((t) => t && (t.id === ref || t.key === ref)) || null;
}

/**
 * The gate every read passes: the table exists AND this viewer's role may read
 * it. Kept as one function because the 404 and the 403 belong together — a
 * caller that checks only the first has written an access-control hole that
 * looks like ordinary code.
 */
function requireReadableTable(ctx, ref) {
    const table = findTable(ctx.model, ref);
    if (!table) throw readError(404, 'Table not found');
    if (!rlsGateway.canRead(table, roleFor(ctx, table))) {
        if (isLayerTable(table)) require('./warehouse/audit.mts').auditLayerRefusal(ctx, table);
        throw readError(403, 'Forbidden');
    }
    return table;
}

/**
 * WHERE the rows of this table are stored, and with which rights they are read —
 * the only place in this file where the two kinds of table part ways.
 *
 * Delivers the same four things for both, so that everything AFTER this function stays
 * one implementation: the table description for the compiler, the role with which the
 * access filter is compiled, the viewer that filter binds against, and the dialect. The
 * storage itself sits in `query`.
 *
 * The app's OWN storage keeps exactly the behaviour it had: `dialect: undefined` lets
 * resolveDialect fall through to the process-wide STUDIO_APP_ENGINE, exactly as leaving
 * out the option did.
 *
 * MEMOISED PER CONTEXT, no longer. A batch reads up to 25 descriptors with one ctx and
 * would otherwise fetch the table, the grants and two principals from the database again
 * per descriptor. A ctx lives for one request, so this has the same lifetime as
 * `req._dtPrincipal` in auth/datatableAccess — and explicitly NOT a grade that a next read
 * survives (core/automationRunner/datatableResolve.js, refusal 2). What is kept is the
 * PROMISE, not the result: a refusal then holds for all 25, exactly as it held for the first.
 */
function readPlan(ctx, table) {
    if (!datatableSource.isDatatableBacked(table)) {
        return Promise.resolve({
            tableMeta: table,
            role: roleFor(ctx, table),
            viewer: viewerFor(ctx, table),
            dialect: undefined,
            query: (sql, params) => studioAppDbStore.query(ctx.ownerScope, ctx.app.id, sql, params),
        });
    }
    if (!ctx._datatablePlans) ctx._datatablePlans = new Map();
    const key = table.id || table.key;
    if (!ctx._datatablePlans.has(key)) {
        ctx._datatablePlans.set(key, datatableSource.resolveDatatableRead(ctx, table).then((resolved) => {
            // A linked table that MIRRORS an EXTERNAL SOURCE: someone looks at it, so refresh
            // the copy in the background if it is older than its schema (stale-while-serve).
            // Once per request — this plan is memoised per ctx — and never affecting the
            // answer. The register answers `false` for an ordinary table, so the question
            // need not be asked here.
            try {
                require('../core/dataEngine/sources').kickStale(resolved.datatable, { reason: 'view' });
            } catch (err) { bestEffort('appStudio/dataReadRunner:readPlan', err); /* a background refresh is never a reason to fail a read */ }
            return resolved;
        }).then((resolved) => ({
            tableMeta: resolved.tableMeta,
            // The GRADE is the role here: the access block comes from the datatable
            // (synthesizeAccess), not from the app.
            role: resolved.grade,
            viewer: resolved.viewer,
            dialect: resolved.dialect,
            query: (sql, params) => {
                const datatableDbStore = require('../stores/datatableDbStore');
                // ownerId and entityId are BOTH the SCOPE key — the unit of storage is the scope,
                // not one table (stores/datatableDbStore.js).
                return datatableDbStore.query(resolved.scopeKey, resolved.scopeKey, sql, params);
            },
        })));
    }
    return ctx._datatablePlans.get(key);
}

/**
 * A page of records, keyset-paginated.
 *
 * The compiler asks for limit+1 rows so "is there a next page" needs no second
 * query; trimming that extra row and minting the cursor is this function's job
 * and must not be copied into each router.
 *
 * `opts` is a read descriptor; recordListDescriptor picks the query fields the
 * compiler takes, so a caller may hand over a whole batch read. `match` (how the
 * filters join) and `search` (a free search over some columns) travel only when
 * the request carries them, so a read without them compiles as it always did.
 *
 * Read-time computed fields are evaluated (queryWithComputed); one that reads
 * empty is named in `notes`, which is present only then.
 *
 * `total: true` (exactly true) adds `total`: how many records match the whole
 * read, counted with the same WHERE (row rules, filters) and without the page.
 * A read without it answers exactly as before, with no count query.
 */
async function runRecordList(ctx, table, opts = {}) {
    const plan = await readPlan(ctx, table);
    const accessFilter = rlsGateway.compileAccessFilter(plan.tableMeta, plan.role, plan.viewer, 'read', { dialect: plan.dialect });
    // Reading through a relation (expand, a relation.field filter) stays inside the app's own
    // storage: a linked Studio table gets no model to resolve relations in, so the compiler
    // refuses those by name. `fields` narrows either kind of table.
    const read = relationRead(datatableSource.isDatatableBacked(table) ? null : ctx.model, plan.tableMeta, opts, plan);
    if (read && read.expand !== undefined && datatableSource.isDatatableBacked(table)) {
        throw readError(400, 'A linked Studio table cannot expand a relation.');
    }
    const descriptor = recordListDescriptor(opts, { cursor: opts.cursor, limit: opts.limit, dialect: plan.dialect, readTimeComputed: true });
    const compiled = queryCompiler.compileRecordList(plan.tableMeta, descriptor, accessFilter, read);
    const { result, notes } = await timedRead(ctx.app, table, 'list', descriptor, () => queryWithComputed(plan.query, compiled));
    const { rows } = /** @type {{ rows: Record<string, unknown>[] }} */ (result);

    /** @type {string | null} */
    let nextCursor = null;
    if (rows.length > compiled.limit) {
        const last = rows[compiled.limit - 1];
        rows.length = compiled.limit;
        nextCursor = queryCompiler.nextCursor(compiled, last);
    }
    const total = opts.total === true ? { total: await countRecords(plan, descriptor, accessFilter, read) } : {};
    // The related rows, each under its own table's row rules, and only the columns asked for.
    const records = await finishRecords(compiled, rows, plan.query);
    return { records, nextCursor, ...total, ...(notes.length ? { notes } : {}), ...require('./warehouse/modelScales.mts').scalesOf(plan.tableMeta) };
}

/**
 * The size of a whole record read: one COUNT over the read's own WHERE.
 * @param {ReadPlan} plan
 * @param {Record<string, unknown>} descriptor  the compileRecordList options of the read
 * @param {{ where: string, params: unknown[] }} accessFilter
 * @param {unknown} [read]  the relation read of the list, for a filter on a linked record's field
 */
async function countRecords(plan, descriptor, accessFilter, read) {
    const { sql, params } = queryCompiler.compileRecordCount(plan.tableMeta, descriptor, accessFilter, read);
    const { rows } = await plan.query(sql, params);
    // Postgres answers COUNT(*) as a bigint, which the driver hands over as text.
    const n = Number(rows[0] && rows[0].total);
    return Number.isFinite(n) && n >= 0 ? n : 0;
}

/** An inline aggregate descriptor — a count/sum/group-by with no saved dataset. */
async function runInlineAggregate(ctx, table, descriptor = {}) {
    const plan = await readPlan(ctx, table);
    const accessFilter = rlsGateway.compileAccessFilter(plan.tableMeta, plan.role, plan.viewer, 'read', { dialect: plan.dialect });
    // A groupBy through a relation reads the related table under the same role and viewer.
    const related = relatedForAggregate(datatableSource.isDatatableBacked(table) ? null : ctx.model, plan.tableMeta, descriptor.groupBy, plan, descriptor.filters);
    const aggregate = aggregateDescriptor(descriptor, { limit: descriptor.limit, dialect: plan.dialect });
    const { sql, params } = queryCompiler.compileAggregate(plan.tableMeta, aggregate, accessFilter, related);
    const { rows } = await timedRead(ctx.app, table, 'aggregate', aggregate, () => plan.query(sql, params));
    return { rows };
}

/**
 * A saved dataset, served through the memoising runner.
 *
 * The dataset row is OWNER-scoped (getDataset gates on it) while the access
 * filter runDataset builds is VIEWER-scoped — that split is the whole reason a
 * cached dataset is safe to share between viewers, and it is preserved here
 * unchanged. `params` are the binding's values for the parameters the dataset
 * declares; runDataset ignores them for a dataset that declares none.
 * @param {{ refresh?: boolean, params?: unknown }} [opts]
 */
async function runSavedDataset(ctx, datasetId, opts = {}) {
    const { refresh = false, params } = opts;
    const dataset = studioAppDataStore.getDataset
        ? await studioAppDataStore.getDataset(datasetId, ctx.app.id, ctx.app.userId)
        : null;
    if (!dataset) throw readError(404, 'Dataset not found');
    // A saved measure query: the measures read their own tables, each under the viewer's access.
    // The binding's params are a calculation's parameters, by name.
    if (measureDataset.isMeasureDescriptor(dataset.descriptor)) return runMeasures(ctx, measureDataset.measureDatasetQuery(dataset.descriptor, params), { refresh });
    const table = requireReadableTable(ctx, dataset.tableId);
    // A saved dataset runs through datasetCache, and that talks directly to the app's own
    // database (studioAppDbStore). A table that fetches its rows from a Studio datatable does
    // not exist there — the read would give not rows but an SQL error, and in a batch a
    // status 500 that reads as "broken server" instead of "this cannot be done yet". So it
    // says here what is going on, until the dataset cache knows the same split.
    if (datatableSource.isDatatableBacked(table)) {
        throw readError(501, 'A saved dataset cannot read a linked Studio table yet.');
    }
    const out = await datasetCache.runDataset(ctx.app, ctx.model, dataset, viewerFor(ctx, table), { refresh, params });
    return { rows: out.rows, columns: out.columns, truncated: out.truncated, cached: out.cached };
}

/**
 * A measure query (appStudio/measureRead.mts): the numbers of the data model's measures for this viewer,
 * from the cache when the tables have not changed. Postgres only (engine_pg_required).
 * @param {ReadCtx} ctx
 * @param {Record<string, unknown>} query
 * @param {{ refresh?: boolean }} [opts]
 */
const runMeasures = (ctx, query, opts = {}) => require('./measureRead.mts').runMeasureRead(measureCtx(ctx), query, { refresh: opts.refresh === true });

/** The read kinds a batch may carry (batch descriptors). Connectors are absent on purpose. */
const BATCH_READ_KINDS = new Set(['records', 'aggregate', 'dataset', 'measures', 'measureValues', 'measureRows', 'measureMatrix']);

/**
 * Run ONE descriptor from a batch and answer in the same shape the dedicated
 * endpoint does, so the client can parse a batched answer with the code it
 * already uses for a single one.
 *
 * Connectors are not a read: they run server-side against a third party, live
 * on another router behind another limiter, and can have side effects. A batch
 * that carried them would quietly turn "load this screen" into "call five
 * external APIs in one request", so the kind is simply not in the vocabulary.
 *
 * Returns `{ table }` alongside the payload so the caller can do its own
 * response-time work (the authenticated router kicks a connector refresh for
 * tables it just read); a caller that does not care ignores it.
 */
async function runBatchRead(ctx, read) {
    const kind = read && typeof read.kind === 'string' ? read.kind : '';
    if (!BATCH_READ_KINDS.has(kind)) throw readError(400, 'Unsupported read kind');

    if (kind === 'dataset') {
        const datasetId = read.datasetId;
        if (typeof datasetId !== 'string' || !datasetId) throw readError(400, 'datasetId is required');
        // `sys_*` ids belong to the PLATFORM, not to the app's dataset table —
        // sys_org_members is the organisation's member directory, intercepted
        // by /data/query before it ever reaches a lookup. Refused as a 400
        // rather than left to fall through: getDataset would answer a truthful
        // 404, the client degrades a 404 to "empty", and a people-picker that
        // silently shows nobody is worse than one that says it cannot load.
        if (datasetId.startsWith('sys_')) throw readError(400, 'Platform datasets are not available in a batch');
        const out = await runSavedDataset(ctx, datasetId, { refresh: false, params: read.params });
        // `result` mirrors the dataset-binding contract the runtime reads.
        return { payload: { ...out, result: out.rows }, table: null };
    }

    if (kind === 'measures') return { payload: await runMeasures(ctx, read), table: null };
    // The reads a report screen adds: the values of a dimension filter, the rows behind a number, a matrix of measures (every number a measure read of this viewer).
    if (kind === 'measureValues' || kind === 'measureRows') return { payload: await require('./measureReport.mts').runReportRead(ctx, read), table: null };
    if (kind === 'measureMatrix') return { payload: await require('./measureMatrix.mts').runMeasureMatrix(measureCtx(ctx), read), table: null };

    const table = requireReadableTable(ctx, read.tableId);
    if (kind === 'aggregate') {
        return { payload: await runInlineAggregate(ctx, table, read), table };
    }
    return { payload: await runRecordList(ctx, table, read), table };
}

/**
 * Run a whole batch. Never rejects on a descriptor's account: one bad table
 * reference must not blank the other eleven components on the screen, so each
 * read answers for itself and the transport-level result is always a success.
 *
 * A refusal is reported with the status the dedicated endpoint would have
 * used, because the client's fail-soft rules key off exactly that (a 404 on a
 * records read degrades to an empty list, as it always has).
 * @param {Parameters<typeof runRecordList>[0]} ctx
 * @param {Array<{ id?: string, [k: string]: unknown }>} reads
 * @param {{ onTable?: (table: unknown) => void }} [opts]
 */
async function runBatch(ctx, reads, { onTable } = {}) {
    const results = [];
    for (const read of Array.isArray(reads) ? reads : []) {
        const id = read && typeof read.id === 'string' ? read.id : null;
        if (!id) {
            // Unaddressable: the client could not match it to a binding anyway.
            results.push({ id: null, ok: false, status: 400, error: 'Each read needs an id' });
            continue;
        }
        try {
            const { payload, table } = await runBatchRead(ctx, read);
            if (table && typeof onTable === 'function') onTable(table);
            results.push({ id, ok: true, data: payload });
        } catch (err) {
            if (isQueryTimeout(err)) {
                // Too slow, not broken: its own status and code, so the client says so.
                results.push({ id, ok: false, status: 504, code: QUERY_TIMEOUT, error: 'The data took too long to load and the request was stopped' });
                log.warn('[DataReadRunner/batch] a read ran past the statement deadline', { tableId: read.tableId });
                continue;
            }
            const status = err && err.safe === true && typeof err.status === 'number' ? err.status : restrictedReadStatus(ctx, read, err);
            const code = err && err.safe === true && typeof err.code === 'string' ? { code: err.code } : {};
            results.push({
                id,
                ok: false,
                status,
                ...code,
                error: status === 500 ? 'Data request failed' : /** @type {Error} */ (err).message,
            });
            if (status === 500) log.error(`[DataReadRunner/batch] ${err && /** @type {Error} */ (err).message}`);
        }
    }
    return results;
}

/**
 * The status of a batch read the compiler refused. 500, as always, except on a table that hides
 * a field from this viewer's role (column rights): there a refused read is the ordinary answer to
 * a component that uses the field (the dedicated endpoint's 422 and sentence), not a broken server
 * to log on every page view.
 * @param {ReadCtx} ctx
 * @param {BatchRead} read
 * @param {unknown} err
 */
function restrictedReadStatus(ctx, read, err) {
    if (!err || /** @type {Error} */ (err).name !== 'CompileError') return 500;
    const table = findTable(ctx.model, read.tableId);
    const columns = table ? rlsGateway.columnRightsFor(table, roleFor(ctx, table)) : null;
    return columns && columns.hidden.length ? 422 : 500;
}

module.exports = {
    readError,
    findTable,
    requireReadableTable,
    readPlan,
    runRecordList,
    runInlineAggregate,
    runSavedDataset,
    runMeasures,
    runBatchRead,
    runBatch,
    BATCH_READ_KINDS,
};

/**
 * @typedef {import('./actionExecutor/shared').DataModel} DataModel
 * @typedef {import('./actionExecutor/shared').DataTable} DataTable
 * @typedef {{ rows: Array<Record<string, any>>, columns?: unknown[], truncated?: boolean }} QueryResult  raw database rows
 * @typedef {{ tableMeta: DataTable, role: string | null | undefined, viewer: Record<string, unknown> | undefined, dialect: string | undefined, query: (sql: string, params: unknown[]) => Promise<QueryResult> }} ReadPlan  where a table's rows live and under which rights
 * @typedef {{
 *   model: DataModel, role?: string | null, viewer?: Record<string, unknown>, viewerId?: string | null, layerRole?: string | null,
 *   app: { id: string, userId: string, organizationId?: string | null }, ownerScope: string,
 *   _datatablePlans?: Map<string, Promise<ReadPlan>>,
 * }} ReadCtx  the per-request context of a read
 * @typedef {{ id?: unknown, kind?: unknown, datasetId?: unknown, tableId?: unknown, filters?: unknown, groupBy?: unknown, aggregates?: unknown, sort?: unknown, orderBy?: unknown, groupFilter?: unknown, expand?: unknown, fields?: unknown, cursor?: string | null, limit?: unknown, total?: unknown, params?: unknown }} BatchRead  one descriptor of a batch (`params`: a dataset's parameter values)
 */
