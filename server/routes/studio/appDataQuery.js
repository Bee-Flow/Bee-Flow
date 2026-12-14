// @typecheck strict
/**
 * App Studio data routes: reading in bulk. The owner's streamed export,
 * a read descriptor (POST /data/query) and a batch of them. The route
 * table stays in routes/studioAppData.js. Split out of it; behaviour
 * unchanged.
 */

const log = require('../../telemetry/log');
const studioAppDataStore = require('../../stores/studioAppDataStore');
const { recordPages } = require('../../core/dataEngine/recordPages.mts');
const rlsGateway = require('../../appStudio/rlsGateway');
const dataReadRunner = require('../../appStudio/dataReadRunner');
const datatableSource = require('../../appStudio/datatableSource');
const userStore = require('../../stores/userStore');
const { MAX_BATCH_READS, loadOwnedApp, handleErr, resolveDataContext, kickStaleSync } = require('./appDataContext');

// ═══════════════════════════════════════════════════════════════════
// Export — the owner's copy of their own data
// ═══════════════════════════════════════════════════════════════════

// How many rows one keyset page pulls while streaming an export. Well under
// the engine's 10k result cap, small enough that a 500k-row app never holds a
// big array in memory: each page is written out and dropped.
const EXPORT_PAGE_ROWS = 500;

/**
 * GET /:id/data/export — the whole app database as one streamed JSON bundle.
 *
 * There was no export at all before: the per-app SQLite blob WAS the only
 * artifact, and nothing surfaced it. That made "get my data out" an operator
 * task and left GDPR portability resting on a file nobody could reach.
 *
 * Owner-only (the data belongs to the app, not to whoever can open it), read
 * limiter, and rows go through the OWNER's access filter — which resolveScope
 * short-circuits to full — so the bundle is complete rather than a viewer's
 * slice. Written as a stream: table by table, page by page, so the response
 * starts immediately and memory stays flat.
 * @param {import('express').Request<{ id: string }>} req
 * @param {import('express').Response} res
 */
async function exportData(req, res) {
    let started = false;
    try {
        const app = await loadOwnedApp(req, res);
        if (!app) return;

        const meta = await studioAppDataStore.getDataModel(app.id, app.userId);
        const model = meta && meta.model && typeof meta.model === 'object' ? meta.model : null;
        if (!model || !Array.isArray(model.tables)) return res.status(404).json({ error: 'App has no data model' });

        const ownerViewer = { id: app.userId, role: 'owner' };
        const stamp = new Date().toISOString();
        const safeName = String(app.name || 'app').replace(/[^A-Za-z0-9_-]+/g, '-').slice(0, 60) || 'app';

        // ── Every read plan BEFORE the first byte ───────────────────
        // A linked table used to read the EMPTY shadow table in the app database
        // here and came out of the export as `[]` — a file claiming a table is
        // empty while its rows exist. In a privacy product that is the file
        // someone answers a subject access request or a migration with, and
        // "empty" and "lives somewhere else" are different answers.
        //
        // They are now exported along, from the datatable, with the OWNER's
        // grade (the owner is who asks for the export — `loadOwnedApp`). If one
        // cannot be read, the whole export fails with its reason, and it does
        // so HERE: once under way the status is already 200 and the refusal
        // would arrive as valid, complete JSON.
        const exportCtx = {
            app, ownerScope: app.userId, viewerId: app.userId, model,
            role: 'owner', viewer: ownerViewer,
        };
        const plans = new Map();
        /** @type {Record<string, { datatableId: string | null, mode: string | null }>} */
        const linkedTables = {};
        for (const table of model.tables) {
            if (!table || !table.key) continue;
            plans.set(table.key, await dataReadRunner.readPlan(exportCtx, table));
            if (datatableSource.isDatatableBacked(table)) {
                const src = (table.source && typeof table.source === 'object') ? table.source : {};
                // The origin belongs in the file: without this line it holds a
                // table with rows the app does not own, with nothing saying
                // where they come from or where they stay.
                linkedTables[table.key] = {
                    datatableId: typeof src.datatableId === 'string' ? src.datatableId : null,
                    mode: typeof src.mode === 'string' ? src.mode : null,
                };
            }
        }

        res.setHeader('Content-Type', 'application/json; charset=utf-8');
        res.setHeader('Content-Disposition', `attachment; filename="${safeName}-export.json"`);
        started = true;

        res.write(`{"app":${JSON.stringify({ id: app.id, name: app.name })},`
            + `"exportedAt":${JSON.stringify(stamp)},`
            + `"modelVersion":${JSON.stringify(/** @type {NonNullable<typeof meta>} */ (meta).modelVersion ?? null)},` // there is a model, so there is its row
            + `"model":${JSON.stringify(model)},`
            + `"linkedTables":${JSON.stringify(linkedTables)},"tables":{`);

        let firstTable = true;
        for (const table of model.tables) {
            if (!table || !table.key) continue;
            res.write(`${firstTable ? '' : ','}${JSON.stringify(table.key)}:[`);
            firstTable = false;

            const plan = plans.get(table.key);
            const accessFilter = rlsGateway.compileAccessFilter(
                plan.tableMeta, plan.role, plan.viewer, 'read', { dialect: plan.dialect });
            let firstRow = true;
            // Keyset pages, not OFFSET: the compiler's own pagination, so a
            // concurrent insert can't make the export skip or repeat a row.
            // The walker mints each cursor (a raw table reads in load order, with a cursor of its own).
            for await (const page of recordPages(plan.tableMeta, { pageRows: EXPORT_PAGE_ROWS, dialect: plan.dialect }, accessFilter, plan.query)) {
                for (const row of page) {
                    res.write(`${firstRow ? '' : ','}${JSON.stringify(row)}`);
                    firstRow = false;
                }
            }
            res.write(']');
        }
        res.end('}}');
    } catch (err) {
        // Once bytes are on the wire the status is already 200 — abort the
        // stream rather than appending an error object that would look like
        // valid, complete JSON to a naive reader.
        if (started) {
            log.error(`[StudioAppData/export] ${err && /** @type {Error} */ (err).message}`);
            return res.destroy(err);
        }
        handleErr(res, err, 'export');
    }
}

/**
 * @param {import('express').Request<{ id: string }>} req
 * @param {import('express').Response} res
 */
async function queryData(req, res) {
    try {
        const ctx = await resolveDataContext(req, res);
        if (!ctx) return;
        const body = (req.body && typeof req.body === 'object' && !Array.isArray(req.body)) ? req.body : {};

        // ── Saved dataset → scope-partitioned, cache-aware runDataset ──────
        // The dataset is owner-scoped (getDataset gates ownership); the viewer
        // runs acts-as-owner for the DB handle while the access filter (built
        // inside runDataset from the VIEWER's role) still scopes rows. Results
        // are memoised per viewer_scope_key + params_hash + data_version.
        // ── Reserved platform dataset → the organisation's member list ─────
        // Intercepted BEFORE getDataset, because this id belongs to the
        // platform and the app's own dataset table has never heard of it.
        // Three gates, all of which must pass: the app is visible to this
        // viewer (resolveDataContext → loadVisibleApp), the app declared that
        // it reads the directory, and the org is the APP's org rather than the
        // viewer's — canReadStudioApp already requires the viewer to be in it,
        // so taking it from the app makes cross-org leakage structurally
        // impossible instead of merely unlikely.
        if (body.datasetId === 'sys_org_members') {
            if (!ctx.model?.directory?.orgMembers) {
                return res.status(403).json({ error: 'This app does not read the organisation directory' });
            }
            const orgId = ctx.app.organizationId || null;
            const members = orgId ? await userStore.getOrgMembersForDirectory(orgId) : [];
            const rows = members.map((m) => ({
                id: m.id,
                name: m.displayName || m.username || m.id,
                username: m.username || null,
                avatarType: m.avatarType || null,
            }));
            // `result` mirrors the runtime dataset contract; `rows` the builder.
            return res.json({ rows, result: rows });
        }

        if (typeof body.datasetId === 'string' && body.datasetId) {
            const refresh = req.query.refresh === '1' || req.query.refresh === 'true';
            const out = await dataReadRunner.runSavedDataset(ctx, body.datasetId, { refresh, params: body.params });
            // `result` mirrors the runtime dataset-binding contract (useAppDataSource
            // reads body.result); `rows`/`columns`/`cached` power the query builder.
            return res.json({ ...out, result: out.rows });
        }

        // ── Inline aggregate descriptor → live (unchanged live path) ───────
        const descriptor = (body.aggregate && typeof body.aggregate === 'object') ? body.aggregate : body;
        const table = dataReadRunner.requireReadableTable(ctx, body.tableId);
        res.json(await dataReadRunner.runInlineAggregate(ctx, table, descriptor));
    } catch (err) { handleErr(res, err, 'query'); }
}

// ═══════════════════════════════════════════════════════════════════
// POST /:id/data/batch — many reads, one request
// ═══════════════════════════════════════════════════════════════════
//
// A screen binds one component to one query, and the runtime used to spend one
// HTTP request per binding: a 19-tile dashboard opened for a third of the
// viewer's whole per-minute budget, and a few clicks on top of it produced the
// 429 that reads as "this could not be loaded". Batching collapses a screen
// load into one or two requests.
//
// The contract is what makes it safe to adopt:
//   • ALWAYS 200 with `{ results: [...] }` once the app resolves. A descriptor
//     that fails answers for itself ({ ok:false, status }) with the status the
//     dedicated endpoint would have used, so the client's existing fail-soft
//     rules apply unchanged.
//   • A NON-200, or a 200 whose body is not `{ results: [...] }`, means this
//     route is not there — an older server, a proxy, a fail-closed public or
//     demo transport that answers 404 for a suffix it does not know. The client
//     treats that as "cannot batch" and replays every read individually. It is
//     never, under any circumstance, read as "no data": a silently empty page is
//     the one failure mode this endpoint could otherwise introduce.
//   • Access control is not re-implemented here. Every read goes through
//     dataReadRunner, which is the same code path the single-read endpoints use.
const REPORT_KINDS = new Set(['measureValues', 'measureRows', 'measureMatrix']);

/**
 * The reads of a report screen (the values of a filter, the rows behind a number) are a person's
 * view of the data: a builder in the designer gets them by their own app role and its row rules,
 * never as the owner. Those reads are run again under that role and take the place of the first answers.
 * @param {import('express').Request<{ id: string }, any, any, any>} req
 * @param {import('express').Response} res
 * @param {import('../../appStudio/dataReadRunner').ReadCtx} ctx
 * @param {Array<{ kind?: unknown }>} reads
 * @param {Array<unknown>} results
 */
async function reportReadsAsApp(req, res, ctx, reads, results) {
    if (res.locals?.buildRole !== 'builder' || !reads.some((r) => REPORT_KINDS.has(String(r?.kind)))) return;
    const own = await resolveDataContext(req, res, { asApp: true });
    if (!own) return;
    const idx = reads.map((r, i) => (REPORT_KINDS.has(String(r?.kind)) ? i : -1)).filter((i) => i >= 0);
    const again = await dataReadRunner.runBatch(own, idx.map((i) => reads[i]));
    idx.forEach((i, n) => { results[i] = again[n]; });
}
/**
 * @param {import('express').Request<{ id: string }>} req
 * @param {import('express').Response} res
 */
async function batchRead(req, res) {
    try {
        const body = (req.body && typeof req.body === 'object' && !Array.isArray(req.body)) ? req.body : {};
        const reads = Array.isArray(body.reads) ? body.reads : null;
        if (!reads) return res.status(400).json({ error: '`reads` must be an array' });
        if (reads.length > MAX_BATCH_READS) {
            return res.status(400).json({ error: `At most ${MAX_BATCH_READS} reads per batch` });
        }
        if (reads.length === 0) return res.json({ results: [] });

        const ctx = await resolveDataContext(req, res);
        if (!ctx) return; // 404/403 already sent — the client downgrades, it never renders empty

        // Kicking a connector refresh per DISTINCT table: a batch that reads the
        // same table three times must not start three syncs.
        const touched = new Map();
        const results = await dataReadRunner.runBatch(ctx, reads, {
            onTable: (table) => {
                const t = /** @type {{ id?: unknown }} */ (table); // the runner hands over the table row it read
                if (!touched.has(t.id)) touched.set(t.id, t);
            },
        });
        await reportReadsAsApp(req, res, ctx, reads, results);

        res.json({ results, appVersion: ctx.app.publishedVersion ?? null });
        for (const table of touched.values()) kickStaleSync({ ...ctx, table });
    } catch (err) { handleErr(res, err, 'batch'); }
}

/**
 * Same read and calculation as a click in a published app. A preview has no formula scope
 * and cannot post a step or choose a viewer. The table is always read under the caller's role.
 * @param {import('express').Request<{ id: string }>} req
 * @param {import('express').Response} res
 */
async function previewAnalysis(req, res) {
    const { analyze, parseOptions } = require('../../appStudio/analytics/engine.mts');
    const { readRows } = require('../../appStudio/analytics/read.mts');
    const { AnalysisError } = require('../../appStudio/analytics/values.mts');
    try {
        const { tableId, analysis, where } = req.body;
        const ctx = await resolveDataContext(req, res, { tableId, asApp: true });
        if (!ctx) return;
        const opts = parseOptions(analysis);
        const filters = where ? [{ field: where.field, op: 'eq', value: where.value }] : [];
        const rows = await readRows(ctx, tableId, opts, { filters });
        res.setHeader('Cache-Control', 'no-store');
        return res.json(analyze(rows, opts));
    } catch (err) {
        if (err instanceof AnalysisError) {
            const denied = err.code === 'analysis_access' || err.code === 'analysis_raw';
            return res.status(denied ? 403 : 422).json({ code: err.code, error: err.message });
        }
        return handleErr(res, err, 'analysis');
    }
}

module.exports = { exportData, queryData, batchRead, previewAnalysis };
