/** @typedef {import('express-serve-static-core').NextFunction} NextFunction */
// @typecheck strict
/**
 * App Studio data routes (routes/studioAppData.js): what every handler
 * shares. The rate limits and the batch and body budgets, the app
 * visibility gates, error handling, the data context a read or write runs
 * in (viewer, role, table), the table projection, the list query, the
 * stale-sync kick, linked-table flags and the single-record read. Split
 * out of routes/studioAppData.js; behaviour unchanged.
 */

const express = require('express');
const log = require('../../telemetry/log');
const { HttpError } = require('../../core/http/errors');
const studioAppStore = require('../../stores/studioAppStore');
const studioAppDataStore = require('../../stores/studioAppDataStore');
const queryCompiler = require('../../appStudio/queryCompiler');
const { queryWithComputed } = require('../../core/dataEngine/computedRead.mts');
const { isQueryTimeout, QUERY_TIMEOUT } = require('../../core/dataEngine/queryTimeout.mts');
const { fillLinkedRecords } = require('../../core/dataEngine/relationRead.mts');
const rlsGateway = require('../../appStudio/rlsGateway');
const { isLayerTable } = require('../../appStudio/warehouse/aiRowGate.mts');
const dataReadRunner = require('../../appStudio/dataReadRunner');
const datatableSource = require('../../appStudio/datatableSource');
const { resolveAudienceContext } = require('../../auth/audience');
const { sessionUser } = require('../../core/http/sessionUser');
const { withViewerAttributes } = require('../../appStudio/viewerAttributes.mts');
const { parseListQuery, optionalListQuery } = require('./appListQuery');
const { designerRead, modelFor } = require('./appDataBuildRole');

/**
 * @typedef {import('../../appStudio/builderTools/dataTools').DataTable} DataTable
 * @typedef {import('../../appStudio/builderTools/dataTools').DataModel} DataModel
 * @typedef {NonNullable<Awaited<ReturnType<typeof studioAppStore.getStudioApp>>>} StudioApp
 * @typedef {{ app: StudioApp, ownerScope: string, viewerId: string, model: DataModel, role: Awaited<ReturnType<typeof rlsGateway.resolveViewerRole>>, viewer: ReturnType<typeof buildViewer>, table?: DataTable, layerRole?: Awaited<ReturnType<typeof rlsGateway.resolveViewerRole>> }} DataContext
 */

// The rate limits and the batch budget: ./appDataLimits.js.
const { readLimiter, writeLimiter, readDescriptorLimiter, exportViewLimiter, MAX_BATCH_READS } = require('./appDataLimits');

// ── Body budget ─────────────────────────────────────────────────────
const MAX_BODY_BYTES = 64 * 1024;
const jsonBody = express.json({ limit: MAX_BODY_BYTES });

/**
 * @param {import('express').Request} req
 * @param {import('express').Response} res
 * @param {NextFunction} next
 */
function requireJson(req, res, next) {
    const ct = req.headers['content-type'];
    if (ct && !/application\/json/i.test(ct)) {
        return res.status(415).json({ error: 'Content-Type must be application/json' });
    }
    next();
}

/**
 * @param {import('express').Request} req
 * @param {import('express').Response} res
 * @param {NextFunction} next
 */
function bodySizeGuard(req, res, next) {
    if (req.body && typeof req.body === 'object') {
        let bytes = 0;
        try { bytes = Buffer.byteLength(JSON.stringify(req.body), 'utf8'); } catch { bytes = MAX_BODY_BYTES + 1; }
        if (bytes > MAX_BODY_BYTES) {
            return res.status(413).json({ error: 'Request body too large (max 64KB)' });
        }
    }
    next();
}

// ── Audience helper (collapse Sets/null to a plain array) ───────────
/** @param {import('express').Request} req */
async function audienceFor(req) {
    const { orgIds, memberOrgIds, userGroups } = await resolveAudienceContext(req);
    return { orgIdArr: [...(memberOrgIds ?? orgIds ?? [])], userGroups: Array.isArray(userGroups) ? userGroups : [] };
}

// The app-builder role and the decision table, read at call time (routes/studioApps/access.js).
const buildAccess = () => /** @type {{ buildAccessOf: (req: import('express').Request, app: { id: string, userId: string, organizationId?: string | null }) => Promise<'owner' | 'builder' | 'refused' | null>, ownerOnlyError: () => Error }} */ (require('../studioApps/access'));

// ── App visibility gates (mirror studioAppsRun / studioApps) ────────
// Owner always; else published + one audience that carries the viewer — org,
// shared group, or a Studio Project the app is filed into
// (canReadStudioAppAsync). Failure answers 404 and returns null so the caller
// just `if (!app) return`.
/**
 * @param {import('express').Request<{ id: string }>} req
 * @param {import('express').Response} res
 */
async function loadVisibleApp(req, res) {
    const userId = sessionUser(req).id;
    const app = await studioAppStore.getStudioApp(req.params.id);
    if (!app) { res.status(404).json({ error: 'App not found' }); return null; }
    // A builder of the app reaches its data on the routes the decision table opens to builders
    // (appStudio/buildRights.mts), published or not: the designer's reads as the owner, a row
    // written in the preview as a person of the app (resolveDataContext).
    if (app.userId !== userId && await buildAccess().buildAccessOf(req, app) === 'builder') {
        if (res.locals) res.locals.buildRole = 'builder';
        return app;
    }
    if (app.userId !== userId) {
        const { orgIdArr, userGroups } = await audienceFor(req);
        if (!await studioAppStore.canReadStudioAppAsync(app, userId, userGroups, orgIdArr, req.session)) {
            res.status(404).json({ error: 'App not found' });
            return null;
        }
    }
    return app;
}

// Owner-only: readable non-owner → 403; invisible → 404.
/**
 * @param {import('express').Request<{ id: string }>} req
 * @param {import('express').Response} res
 */
async function loadOwnedApp(req, res) {
    const userId = sessionUser(req).id;
    const app = await studioAppStore.getStudioApp(req.params.id);
    if (!app) { res.status(404).json({ error: 'App not found' }); return null; }
    if (!studioAppStore.canWriteStudioApp(app, userId)) {
        // The decision table (appStudio/buildRights.mts): a builder reads what building needs, and
        // hears that the rest is the owner's.
        const access = await buildAccess().buildAccessOf(req, app);
        if (access === 'builder') { if (res.locals) res.locals.buildRole = 'builder'; return app; }
        if (access === 'refused') throw buildAccess().ownerOnlyError();
        const { orgIdArr, userGroups } = await audienceFor(req);
        if (studioAppStore.canReadStudioApp(app, userId, userGroups, orgIdArr)) {
            res.status(403).json({ error: 'Only the app owner can do that' });
            return null;
        }
        res.status(404).json({ error: 'App not found' });
        return null;
    }
    return app;
}

// ── Error handling ──────────────────────────────────────────────────

/**
 * A field rule's refusal (core/dataEngine/fieldRules.mts) names each field: `details.fieldErrors`.
 * @param {{ code?: string, fieldErrors?: unknown }} err
 */
function fieldErrorDetails(err) {
    return err.code === 'field_invalid' && err.fieldErrors ? { fieldErrors: err.fieldErrors } : undefined;
}
// Compile/AccessError carry safe, client-facing validation text with a status;
// everything else is an internal error → generic 500 (no err.message leak).
/**
 * @param {import('express').Response} res
 * @param {Error & { status?: number, safe?: boolean, code?: string, limit?: number, used?: number, fieldErrors?: unknown }} err
 * @param {string} _where
 */
function handleErr(res, err, _where) {
    // Past the statement deadline (either engine): its own code, never the engine's text.
    if (isQueryTimeout(err)) throw new HttpError(504, QUERY_TIMEOUT, 'The data took too long to load and the request was stopped');
    const status = err && typeof err.status === 'number' ? err.status : null;
    // dataReadRunner marks its own refusals `safe` — the same 'Table not found'
    // / 'Forbidden' text these handlers used to return inline. Nothing else in
    // the process sets that flag, so an internal message cannot ride out on it.
    if (err && err.safe === true && status) {
        throw new HttpError(status, err.code || 'data_request_refused', err.message);
    }
    // FROZEN quota contract: a 409 always answers { error, code, limit, used }
    // (studioAppQuota errors carry all four; the FE keys off code).
    if (status === 409) {
        return res.status(409).json({
            error: err.message,
            code: err.code || 'quota_exceeded',
            limit: err.limit,
            used: err.used,
        });
    }
    // Only an HttpError may carry its own message and status (owner_only keeps its sentence by
    // key); anything else is a refusal below or a generic 500 (the terminal handler logs the cause).
    if (err instanceof HttpError) throw err;
    if (status === 422 || status === 400 || status === 403) {
        throw new HttpError(status, err.code || 'data_request_refused', err.message, fieldErrorDetails(err));
    }
    throw Object.assign(new Error('Data request failed'), { cause: err });
}

// ── Shared data context ─────────────────────────────────────────────
// Resolves app → data model → viewer role → (optional) table. Responds + null
// on any failure. The per-app DB is owned by app.userId (ownerScope).
/**
 * @param {import('express').Request<{ id: string }, any, any, any>} req
 * @param {import('express').Response} res
 * @param {{ tableId?: string, asApp?: boolean }} [opts]  asApp: read as a person of the app even where a builder reads as the owner (the reads of a report screen)
 */
async function resolveDataContext(req, res, { tableId, asApp = false } = {}) {
    const app = await loadVisibleApp(req, res);
    if (!app) return null;
    const viewerId = sessionUser(req).id;

    const meta = await studioAppDataStore.getDataModel(app.id, app.userId);
    const stored = /** @type {DataModel | null} */ (meta && meta.model && typeof meta.model === 'object' ? meta.model : null);
    if (!stored || !Array.isArray(stored.tables)) {
        res.status(404).json({ error: 'App has no data model' });
        return null;
    }
    const model = modelFor(res, stored, tableId);

    const { userGroups } = await audienceFor(req);
    // A builder reads the rows in the designer as the owner does; everything else (writing a row in
    // the preview) they do as a person of the app, by their own app role and its row rules.
    // Read as the app's own people when asked to (`asApp`), else as the designer where the caller is one.
    const designer = !asApp && designerRead(req, res);
    const ownRole = await rlsGateway.resolveViewerRole(app, viewerId, model, { userGroups });
    const role = designer ? 'owner' : ownRole;
    // email / groups / orgId, from the user's own row, and only for a model whose row rules read them.
    const viewer = await withViewerAttributes(buildViewer(sessionUser(req), role), model);

    // A builder never reads a warehouse layer as the owner: `layerRole` is their own (appStudio/layerReadRole.mts).
    /** @type {DataContext} */
    const ctx = { app, ownerScope: app.userId, viewerId, model, role, viewer, ...(designer ? { layerRole: ownRole } : {}) };
    if (tableId) {
        const table = model.tables.find((t) => t && (t.id === tableId || t.key === tableId));
        if (!table) { res.status(404).json({ error: 'Table not found' }); return null; }
        ctx.table = table;
    }
    return ctx;
}

// The viewer object exposed to row filters (viewer.<attr>). Deliberately small
// and server-derived — never client-supplied.
/**
 * @param {{ id: string, organizationId?: string }} user
 * @param {string | null} role
 */
function buildViewer(user, role) {
    return {
        id: user.id,
        role: role || null,
        organizationId: user.organizationId || null,
    };
}

// Public projection of a table — fields ONLY. NEVER the access rules,
// rowFilters or roleMapping (those are the owner's secret enforcement config).
//
// `source` stays out too: the id of a Studio datatable belongs to the
// organisation it lives in, not to this app. What the client does need to know
// is in `linkedTableFlags` below — THAT a table is linked and whether it is
// read-only, without saying to what.
//
// `role` is the viewer's: a field that role may not read (column rights) is not
// listed, so the table shows the same fields its records carry.
/**
 * @param {DataTable} t
 * @param {string | null} role
 */
function publicTable(t, role) {
    return {
        id: t.id,
        key: t.key,
        name: t.name,
        icon: t.icon ?? null,
        // AI step editors offer only these ids. Keep the model layer and all access rules private.
        ...(role === 'owner' && !isLayerTable(t) ? { aiLookupEligible: true } : {}),
        ...(/** @type {{ layer?: unknown }} */ (t).layer === 'raw' ? { layer: 'raw' } : {}), // the editor never offers a raw table to a code component
        fields: (Array.isArray(t.fields) ? t.fields : []).filter((f) => rlsGateway.canReadField(t, role, f.key)).map((f) => ({
            id: f.id,
            key: f.key,
            name: f.name,
            type: f.type,
            subtype: f.subtype ?? null,
            required: !!f.required,
            unique: !!f.unique,
            ...(Array.isArray(f.options) ? { options: f.options } : {}),
            // The relation's display field rides along when the model names one: the editor offers it,
            // and an expansion of the relation carries its value as the label.
            ...(f.relation && typeof f.relation === 'object' ? { relation: { table: f.relation.table, ...(typeof f.relation.displayField === 'string' && f.relation.displayField ? { displayField: f.relation.displayField } : {}) } } : {}),
        })),
    };
}

// The cache invalidation + row count after a write used to live here as
// `afterWrite`, with the DELETE route as its only caller. That route now goes
// through actionExecutor.eraseRecord, which does its own bookkeeping — exactly
// as writeRecord already did for create/update. One place that bumps, not two.

/**
 * Stale-while-serve for connector-filled tables.
 *
 * A table that a connector fills is only as fresh as its last refresh. Rather
 * than polling every app on a schedule whether anyone uses it or not, opening a
 * screen that READS such a table kicks a refresh when the data is older than the
 * connector's interval. The viewer is never made to wait: the rows already in
 * the table are what the response returns, and the refresh happens after.
 *
 * Fire-and-forget and fully guarded — syncConnector claims the sync row, so
 * concurrent viewers produce exactly one refresh, and a failure here can never
 * affect the response that already went out.
 * @param {DataContext} ctx
 */
function kickStaleSync(ctx) {
    const model = ctx.model;
    const connectors = Array.isArray(model?.connectors) ? model.connectors : [];
    const feeding = connectors.filter((c) => c && c.sync && c.sync.tableId === /** @type {NonNullable<DataContext['table']>} */ (ctx.table).id && c.sync.refreshOnView !== false);
    if (!feeding.length) return;

    setImmediate(async () => {
        try {
            const connectorSync = require('../../appStudio/connectorSync');
            const appRef = { id: ctx.app.id, userId: ctx.app.userId, organizationId: ctx.app.organizationId || null };
            for (const connector of feeding) {
                const state = await studioAppDataStore.getSyncState(ctx.app.id, connector.id);
                if (!connectorSync.isStale(state, connector.sync, Date.now(), connector.kind)) continue;
                await connectorSync.syncConnector(appRef, model, connector, { reason: 'view' });
            }
        } catch (err) {
            // The response is long gone; a failed background refresh is recorded
            // on the sync row (status/last_error) for the owner to see.
            log.warn(`[StudioAppData] on-view refresh failed for app ${ctx.app.id}: ${/** @type {Error} */ (err).message}`);
        }
    });
}

// ═══════════════════════════════════════════════════════════════════
// Records
// ═══════════════════════════════════════════════════════════════════

/**
 * May this viewer read this LINKED table, and what may the client know about
 * it? → null for an ordinary table, `REFUSED` when the link refuses it.
 *
 * `rlsGateway.canRead` only knows the APP's `access` block. A table that
 * takes its rows from a Studio datatable has a second lock — that datatable's
 * permission ladder — and without this question the table list showed the
 * NAME and the COLUMN NAMES of a table whose rows were then refused with 403.
 *
 * Every refusal, an outage (503) or a broken link (422) included, leaves the
 * table out of the list. That is the meaning `canRead` already had: what is
 * not in it is not for you. The distinction between "empty" and "unreadable"
 * belongs to READING the rows, and that is where it is made — with the
 * status and the reason attached (appStudio/readError.js).
 */
const LINK_REFUSED = Symbol('link_refused');
/**
 * @param {DataContext} ctx
 * @param {DataTable} table
 * @returns {Promise<{ linked: boolean, readOnly: boolean } | typeof LINK_REFUSED | null>}
 */
async function linkedTableFlags(ctx, table) {
    if (!datatableSource.isDatatableBacked(table)) return null;
    try {
        await dataReadRunner.readPlan(ctx, table);
    } catch (e) {
        if (e && e.safe === true) return LINK_REFUSED;
        throw e;
    }
    const mode = table.source && typeof table.source === 'object' ? table.source.mode : null;
    // THAT it is linked and whether it is read-only — never the datatableId.
    return { linked: true, readOnly: mode !== 'readwrite' };
}

/**
 * Read a single record through the READ access filter (hidden rows → null).
 *
 * Through `dataReadRunner.readPlan`, like the list, and that is the whole
 * change. This function used to compile against `ctx.table` and read
 * `studioAppDbStore` directly, so for a table that takes its rows from a
 * Studio datatable it hit the EMPTY shadow table: a detail screen said
 * "Record not found" every time, and the re-read after POST/PATCH showed the
 * row that had just landed in the wrong store as proof that it worked.
 * `readPlan` is built precisely to keep that split in one place; there was no
 * reason to go around it.
 *
 * A refusal of the link (403/422/503, `safe`) comes OUT of here as a throw and
 * is passed on verbatim by handleErr. Only the callers that read the row as a
 * by-product (`.catch(() => null)` after a write) swallow it: there the write
 * already succeeded and the re-read is an extra.
 * @param {DataContext} ctx
 * @param {string} recordId
 */
async function readOne(ctx, recordId) {
    const plan = await dataReadRunner.readPlan(ctx, ctx.table);
    const accessFilter = rlsGateway.compileAccessFilter(
        plan.tableMeta, plan.role, plan.viewer, 'read', { dialect: plan.dialect });
    const compiled = queryCompiler.compileGetById(
        plan.tableMeta, recordId, accessFilter, { dialect: plan.dialect, readTimeComputed: true });
    // Read-time computed fields are evaluated; one that fails reads empty.
    const { result } = await queryWithComputed(plan.query, compiled);
    const { rows } = /** @type {{ rows: Record<string, unknown>[] }} */ (result);
    if (!rows || !rows.length) return null;
    // Lookups, rollups and many relations, each under its own table's row rules (own storage only).
    const model = datatableSource.isDatatableBacked(ctx.table) ? null : ctx.model;
    const [row] = await fillLinkedRecords(model, plan.tableMeta, plan, [rows[0]], plan.query);
    return row;
}
module.exports = { readLimiter, writeLimiter, readDescriptorLimiter, exportViewLimiter, MAX_BATCH_READS, jsonBody, requireJson, bodySizeGuard, audienceFor, loadVisibleApp, loadOwnedApp, handleErr, resolveDataContext, buildViewer, publicTable, parseListQuery, optionalListQuery, kickStaleSync, LINK_REFUSED, linkedTableFlags, readOne };
