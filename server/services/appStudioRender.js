// @typecheck
/**
 * App Studio — server-side screen render + screenshot.
 *
 * Lets the builder AI SEE a screen it just assembled: the prebuilt runtime
 * bundle (agent-hub `npm run build:runtime` → server/vendor/app-runtime/) is
 * served to the shared bf-browser IN-PROCESS via page.route() against a fake
 * origin — the browser is network-isolated by design and must stay that way,
 * so the page is handed to it rather than navigated to.
 *
 * The screenshot is TRUTHFUL because the data is real: every record/records/
 * aggregate/dataset binding on the screen is executed read-only through the
 * ONLY sanctioned read paths (queryCompiler + rlsGateway access filters,
 * datasetCache.runDataset — the same machinery appDryRun.js uses), as the
 * owner or as `asRole`, and the resolved rows are handed to mount() as a
 * pre-filled DataContext state. Zero network requests happen in the page.
 *
 * Contract (never throws at the caller):
 *   renderAppScreenshot({ app, definition, model, screenId, asRole, viewport })
 *     → { ok:true, png:Buffer, dataUrl, width, height, ... }
 *     | { ok:false, unavailable:true, reason:'<one plain sentence>' }
 */
'use strict';

const fs = require('fs').promises;
const path = require('path');
const stableJson = require('../utils/stableJson');

const { collectDataBindings } = require('../appStudio/collectDataBindings');
const queryCompiler = require('../core/dataEngine/queryCompiler');
const { recordListDescriptor, aggregateDescriptor } = require('../core/dataEngine/readDescriptor.mts');
const { queryWithComputed } = require('../core/dataEngine/computedRead.mts');
const rlsGateway = require('../appStudio/rlsGateway');
const { relatedForAggregate } = require('../core/dataEngine/aggregateRelated.mts');
const { relationRead, finishRecords } = require('../core/dataEngine/relationRead.mts');
const { initialVariableValues } = require('../shared/appDefinition/variableScopes.mjs');
const { ROLE_PROBE_VIEWER_ID } = require('../appStudio/appDryRun');
const { RENDER_PLAN, planShape, planFilters, planParams } = require('../shared/appDefinition/bindingPlan.mjs');
const { fallback, bestEffort } = require('../utils/bestEffort');
// The view (chrome, state, appearance, hostTheme, nodeId), the in-process fonts and assets,
// and the still capture live next to this file: this one is at its line budget.
const renderView = require('./appStudioRenderView.mts');
const { makeFileFulfil } = require('./appStudioRenderFiles.mts');
const { STILL_CSS, shoot, waitForFonts } = require('./appStudioRenderShot.mts');

const RUNTIME_DIR = path.join(__dirname, '..', 'vendor', 'app-runtime');
const BUNDLE_JS = 'app-runtime.mjs';
const BUNDLE_CSS = 'app-runtime.css';

const VIEWPORTS = {
    desktop: { width: 1280, height: 800 },
    tablet: { width: 834, height: 1112 },
    mobile: { width: 390, height: 844 },
};
// The bundle is served locally (no CDN round-trips like webpageRender's
// esm.sh path), so mount should be fast; the hard cap covers a cold browser
// container spawn on top of navigation + mount + settle.
const NAV_TIMEOUT_MS = 15000;
const MOUNT_WAIT_MS = 10000;
const SETTLE_MS = 500;
const HARD_TIMEOUT_MS = 45000;
const MAX_DIM = 1280;      // cap longest side before handing the PNG to a model
const MAX_IMG_H = 4000;    // a very tall screen still becomes a bounded image
const MAX_DIAG_MSGS = 25;
// Same trick as webpageRender: a real navigation to a fake origin so module
// scripts execute; every URL under it is fulfilled in-process.
const PREVIEW_ORIGIN = 'https://appstudio-preview.beeflow.local/';

// ── Client-lockstep binding resolution ──────────────────────────────
// The runtime looks dataState entries up by dataCacheKey(resolvedBinding),
// resolving dynamic filter values against its live scope FIRST (resolveBinding
// .js in agent-hub). These small ports must produce byte-identical keys for
// the same binding + scope, or mount() finds no entry and renders "loading".

/** Deterministic JSON with sorted keys — port of the client's key hasher. */
function stableStringify(value) {
    return stableJson.stableStringify(value);
}

/** The client's readExtras: `match` and `search` join the key only when the binding sets them. */
function readExtras(binding) {
    return {
        ...(binding.match ? { match: binding.match } : {}),
        ...(binding.search && binding.kind !== 'aggregate' ? { search: binding.search } : {}),
    };
}

/** Port of the client dataCacheKey for the server-collected binding kinds. */
function dataCacheKey(binding) {
    if (!binding || typeof binding !== 'object') return null;
    if (binding.kind === 'dataset') {
        // Resolved params join the key only when there are any (the client's rule).
        const p = binding.params;
        const keyed = !!p && typeof p === 'object' && !Array.isArray(p) && Object.keys(p).length > 0;
        return `dataset:${binding.datasetId ?? ''}${keyed ? `:${stableStringify(p)}` : ''}`;
    }
    if (binding.kind === 'record' || binding.kind === 'records') {
        const shape = stableStringify({
            filter: binding.filter ?? null,
            sort: binding.sort ?? null,
            limit: binding.limit ?? null,
            ...readExtras(binding),
            ...(binding.orderBy === undefined || binding.orderBy === null ? {} : { orderBy: binding.orderBy }),
            ...(binding.expand === undefined || binding.expand === null ? {} : { expand: binding.expand }),
            ...(binding.fields === undefined || binding.fields === null ? {} : { fields: binding.fields }),
        });
        return `${binding.kind}:${binding.tableId ?? ''}:${shape}`;
    }
    if (binding.kind === 'aggregate') {
        const shape = stableStringify({
            filter: binding.filter ?? null,
            groupBy: binding.groupBy ?? null,
            aggregates: binding.aggregates ?? null,
            sort: binding.sort ?? null,
            limit: binding.limit ?? null,
            ...readExtras(binding),
            ...(binding.orderBy === undefined || binding.orderBy === null ? {} : { orderBy: binding.orderBy }),
            ...(binding.groupFilter === undefined || binding.groupFilter === null ? {} : { groupFilter: binding.groupFilter }),
        });
        return `aggregate:${binding.tableId ?? ''}:${shape}`;
    }
    return null;
}

// The fetch-or-skip decision is the shared binding planner's, with the render's
// own option set (RENDER_PLAN: only the scope roots our screen-level synthetic
// scope fills identically to the mounted runtime's; `item`/`index`, a live
// `form`, action results and `now` are not among them). Its omission/required
// semantics are the client's EXACTLY, because they shape the cache key.

/**
 * The client resolveBindingShape (aggregate descriptor formulas) under the
 * render's roots. Returns { binding } or { skipped:true }.
 */
function resolveShape(binding, scope) {
    const step = planShape(binding, scope, RENDER_PLAN);
    return step.plan === 'fetch' ? { binding: step.binding } : { skipped: true };
}

/** The client resolveBindingParams (a dataset binding's param values) under the render's roots. */
function resolveParams(binding, scope) {
    const step = planParams(binding, scope, RENDER_PLAN);
    return step.plan === 'fetch' ? { binding: step.binding } : { skipped: true };
}

/**
 * The client resolveBindingFilters under the render's roots. Returns
 * { binding } or { skipped:true } (no query, no entry — the renderer lands on
 * the same "no key / different key" outcome for that component). Client:
 * required + unresolved → the whole binding resolves to null (no query at
 * all); optional → the entry is omitted.
 */
function resolveFilters(binding, scope) {
    const step = planFilters(binding, scope, RENDER_PLAN);
    return step.plan === 'fetch' ? { binding: step.binding } : { skipped: true };
}

// ── Data pass — real rows through the sanctioned read paths ─────────

/** Same fallback chain as the client renderer resolves its screen with. */
function resolveScreen(definition, screenId) {
    const screens = (definition && Array.isArray(definition.screens)) ? definition.screens : [];
    return screens.find((s) => s && s.id === screenId)
        || screens.find((s) => s && s.id === definition.homeScreenId)
        || screens[0]
        || null;
}

function findModelTable(model, ref) {
    const tables = (model && Array.isArray(model.tables)) ? model.tables : [];
    return tables.find((t) => t && (t.id === ref || t.key === ref)) || null;
}

/**
 * The expression scope the mounted runtime will build from the same inputs —
 * currentUser is the IDENTICAL object we pass to mount(), so a filter formula
 * like `currentUser.id` resolves to the same value on both sides of the key.
 */
function buildRenderScope(currentUser, variables, screen, view = null) {
    const now = Date.now();
    const today = new Date(now).toISOString().slice(0, 10);
    // A view's state lands on the seeded defaults exactly as the page lays it (mergeRecord in agent-hub
    // appRuntimeScreenshot.tsx); derived variables (schema 3) follow over the same screen-level roots.
    const forms = (view && view.forms) || {};
    const screenRoot = { params: (view && view.screenParams) || {}, id: screen.id, name: screen.name };
    const vars = initialVariableValues(variables, { currentUser, vars: (view && view.vars) || {}, forms, screen: screenRoot, today });
    return { currentUser, vars, forms, screen: screenRoot, now, today };
}

function entryBase(overrides) {
    return {
        status: 'success', result: undefined, error: null, errorCode: null,
        errorProvider: null, tableId: null, datasetId: null, connectorId: null,
        ...overrides,
    };
}

/** One record/records/aggregate binding → a DataContext entry with real rows. */
async function runTableEntry(binding, { model, app, roleArg, viewer, deps }) {
    const base = { tableId: binding.tableId ?? null };
    const emptyResult = binding.kind === 'record' ? null : [];
    const table = findModelTable(model, binding.tableId);
    // The live endpoint 404s an unknown table and the client degrades to an
    // empty result — mirror that, so the screenshot shows the empty region the
    // real screen would show (the dry-run's STATIC pass names the bad ref).
    if (!table) return entryBase({ ...base, result: emptyResult });
    if (!rlsGateway.canRead(table, roleArg)) {
        return entryBase({ ...base, status: 'error', error: 'This role has no read access to this table' });
    }
    try {
        const accessFilter = rlsGateway.compileAccessFilter(table, roleArg, viewer, 'read');
        let rows;
        if (binding.kind === 'aggregate') {
            const { sql, params } = queryCompiler.compileAggregate(table,
                aggregateDescriptor(binding, { filters: binding.filter, limit: binding.limit }), accessFilter,
                relatedForAggregate(model, table, binding.groupBy, { role: roleArg, viewer }, binding.filter));
            const out = await deps.dbQuery(app.userId, app.id, sql, params);
            rows = Array.isArray(out && out.rows) ? out.rows : [];
        } else {
            const compiled = queryCompiler.compileRecordList(table, recordListDescriptor(binding, {
                filters: binding.filter,
                limit: binding.kind === 'record' ? 1 : binding.limit,
                readTimeComputed: true,
            }), accessFilter, relationRead(model, table, { filters: binding.filter, expand: binding.expand, fields: binding.fields }, { role: roleArg, viewer }));
            const { result: out } = await queryWithComputed(
                (/** @type {string} */ sql, /** @type {unknown[]} */ params) => deps.dbQuery(app.userId, app.id, sql, params), compiled);
            // The compiler fetches limit+1 as a pagination probe — drop it.
            rows = await finishRecords(compiled, (Array.isArray(out && out.rows) ? out.rows : []).slice(0, compiled.limit),
                (sql, params) => deps.dbQuery(app.userId, app.id, sql, params));
        }
        const result = binding.kind === 'record' ? (rows[0] ?? null) : rows;
        return entryBase({ ...base, result });
    } catch (e) {
        if (e instanceof rlsGateway.AccessError) {
            return entryBase({ ...base, status: 'error', error: 'This role has no read access to this table' });
        }
        return entryBase({ ...base, status: 'error', error: e && e.message ? e.message : String(e) });
    }
}

/** One dataset binding → a DataContext entry via the cache-aware runner. */
async function runDatasetEntry(binding, { model, app, viewer, deps }) {
    const base = { datasetId: binding.datasetId ?? null };
    try {
        const ds = await deps.getDataset(binding.datasetId, app.id, app.userId);
        // Unknown dataset → the live endpoint 404s → the client stores null.
        if (!ds) return entryBase({ ...base, result: null });
        const out = await deps.runDataset(app, model, ds, viewer, binding.params ? { refresh: false, params: binding.params } : { refresh: false });
        return entryBase({ ...base, result: Array.isArray(out && out.rows) ? out.rows : [] });
    } catch (e) {
        return entryBase({ ...base, status: 'error', error: e && e.message ? e.message : String(e) });
    }
}

/**
 * Execute every binding on the screen and key the results exactly as the
 * runtime DataContext will look them up. Per-binding failures become 'error'
 * entries (what the live screen would show), never a throw.
 */
async function buildDataState({ definition, model, app, screen, roleArg, viewer, currentUser, deps, view = null }) {
    const dataState = {};
    if (!app || !app.id) return dataState; // nothing to read against — bindings render as loading
    const scope = buildRenderScope(currentUser, definition.variables, screen, view);
    for (const { binding } of collectDataBindings(definition, screen.id)) {
        // The client's order: shape, filters, params (each a no-op for a kind it does not touch).
        let resolved = /** @type {{ binding?: any, skipped?: boolean }} */ (resolveShape(binding, scope));
        if (!resolved.skipped) resolved = resolveFilters(resolved.binding, scope);
        if (!resolved.skipped) resolved = resolveParams(resolved.binding, scope);
        if (resolved.skipped) continue;
        const key = dataCacheKey(resolved.binding);
        if (!key || Object.prototype.hasOwnProperty.call(dataState, key)) continue;
        dataState[key] = binding.kind === 'dataset'
            ? await runDatasetEntry(resolved.binding, { model, app, viewer, deps })
            : await runTableEntry(resolved.binding, { model, app, roleArg, viewer, deps });
    }
    return dataState;
}

// ── Document composition + browser capture ──────────────────────────

/**
 * The HTML the browser renders. The payload travels as a JSON script tag
 * (with `<` escaped so `</script>` in app content can't break out); the module
 * script imports mount() from the routed bundle URL and flags completion on
 * window so the capture loop knows when to screenshot.
 */
function composeRenderDocument(payload, { hostTheme = null } = {}) {
    const json = JSON.stringify(payload).replace(/</g, '\\u003c');
    // hostTheme is one of renderView.HOST_THEMES (checked before it gets here); none = the page default.
    const html = hostTheme && renderView.HOST_THEMES.includes(hostTheme) ? `<html data-theme="${hostTheme}">` : '<html>';
    return `<!DOCTYPE html>
${html}
<head>
<meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="${renderView.RENDER_FRAME_CSP}">
<meta name="viewport" content="width=device-width, initial-scale=1">
<link rel="stylesheet" href="/${BUNDLE_CSS}">
<style>html,body{margin:0;padding:0;background:#fff}#root{min-height:100vh}${STILL_CSS}</style>
</head>
<body>
<div id="root"></div>
<script type="application/json" id="bf-payload">${json}</script>
<script type="module">
import { mount } from '/${BUNDLE_JS}';
const payload = JSON.parse(document.getElementById('bf-payload').textContent);
try {
    await mount(document.getElementById('root'), payload);
    window.__bfMounted = true;
} catch (err) {
    window.__bfMountError = String((err && err.message) || err);
}
</script>
</body>
</html>`;
}

/**
 * Default browser edge (injectable): serve the doc + bundle to the shared
 * bf-browser via route fulfilment and screenshot the mounted root. The browser
 * deliberately has no route to this server, so EVERY url under the fake origin
 * is answered in-process; any other request goes through the host screen.
 */
async function captureDocument({ doc, assets, viewport, fulfil = null, target = null, journey = [] }) {
    const browserProvider = require('./browserProvider');
    const consoleErrors = [], pageErrors = [];
    const frames = require('./appStudioRenderFrameLog.mts').frameConsoleCollector(); // the React block frames' console

    return browserProvider.withContext(
        { viewport, deviceScaleFactor: 1, javaScriptEnabled: true },
        async (context) => {
            await require('../core/http/browserRouteGuard').guardContextRequests(context);
            const page = await context.newPage();
            page.setDefaultTimeout(NAV_TIMEOUT_MS);
            page.on('console', (m) => {
                try {
                    const t = m.type();
                    if ((t === 'error' || t === 'warning') && !frames.take(t, m) && consoleErrors.length < MAX_DIAG_MSGS) {
                        consoleErrors.push(`[${t}] ${m.text()}`.slice(0, 300));
                    }
                } catch (err) { fallback('services/appStudioRender:captureDocument', err); /* ignore */ }
            });
            page.on('pageerror', (e) => {
                if (pageErrors.length < MAX_DIAG_MSGS) pageErrors.push(String((e && e.message) || e).slice(0, 300));
            });

            await page.route((u) => u.href.startsWith(PREVIEW_ORIGIN), (route) => {
                const url = route.request().url();
                if (url === PREVIEW_ORIGIN) {
                    return route.fulfill({ status: 200, contentType: 'text/html; charset=utf-8', body: doc });
                }
                const rel = url.slice(PREVIEW_ORIGIN.length).split('?')[0];
                if (Object.prototype.hasOwnProperty.call(assets, rel)) {
                    return route.fulfill({ status: 200, contentType: assets[rel].contentType, body: assets[rel].body });
                }
                // Fonts and the app's own assets (appStudioRenderFiles.mts); anything else is empty.
                return Promise.resolve(fulfil ? fulfil(rel) : null)
                    .catch((e) => fallback('services/appStudioRender:captureDocument#fulfil', e, null))
                    .then((file) => route.fulfill(file ? { status: 200, contentType: file.contentType, body: file.body } : { status: 204, body: '' }));
            });
            await page.goto(PREVIEW_ORIGIN, { waitUntil: 'load', timeout: NAV_TIMEOUT_MS });

            // Resolve on mount OR on a mount error — a hung mount times out and
            // we still screenshot whatever painted (an honest picture of it).
            await page.waitForFunction(
                () => window.__bfMounted === true || !!window.__bfMountError,
                { timeout: MOUNT_WAIT_MS, polling: 100 },
            ).catch((e) => bestEffort('services/appStudioRender:captureDocument#2', e));
            await require('./appStudioRenderCode.mts').settle(page, SETTLE_MS, MOUNT_WAIT_MS); // a code component on its own: until it drew
            const interaction = await require('./appStudioRenderJourney.mts').playComponentJourney(page, journey);
            await waitForFonts(page);

            const mountError = await page.evaluate(() => window.__bfMountError || null).catch((e) => fallback('services/appStudioRender:captureDocument#3', e, null));
            const { png, note } = await shoot(page, target);
            const code = await require('./appStudioRenderCode.mts').readCodeOutcome(page);
            return { png, mountError, consoleErrors, pageErrors, frameLog: await frames.read(page), cropNote: note, code: code && interaction ? { ...code, interaction } : code };
        },
    );
}

// ── Bounding + fail-soft plumbing ───────────────────────────────────

function resolveViewport(viewport) {
    if (viewport && typeof viewport === 'object' && viewport.width && viewport.height) {
        return { width: viewport.width, height: viewport.height };
    }
    return VIEWPORTS[viewport] || VIEWPORTS.desktop;
}

async function withHardTimeout(promise, ms) {
    let t;
    try {
        return await Promise.race([
            promise,
            new Promise((_, reject) => {
                t = setTimeout(() => reject(new Error(`the render timed out after ${Math.round(ms / 1000)}s`)), ms);
            }),
        ]);
    } finally {
        clearTimeout(t);
        // A loser that rejects later must not surface as an unhandled rejection.
        Promise.resolve(promise).catch((e) => bestEffort('services/appStudioRender:withHardTimeout', e));
    }
}

/** Downscale so the image is cheap to send to a model (same caps as webpageRender). */
async function boundPng(pngBuffer, vp) {
    let width = vp.width;
    let height = vp.height;
    try {
        const sharp = require('sharp');
        const meta = await sharp(pngBuffer).metadata();
        width = meta.width || width;
        height = meta.height || height;
        if (width > MAX_DIM || height > MAX_IMG_H) {
            pngBuffer = await sharp(pngBuffer)
                .resize({ width: MAX_DIM, height: MAX_IMG_H, fit: 'inside', withoutEnlargement: true })
                .png({ compressionLevel: 9 })
                .toBuffer();
            const m2 = await sharp(pngBuffer).metadata();
            width = m2.width || width;
            height = m2.height || height;
        }
    } catch (err) { fallback('services/appStudioRender:boundPng', err); /* sharp unavailable — keep the raw PNG */ }
    return { pngBuffer, width, height };
}

async function readRuntimeBundle() {
    try {
        const [js, css] = await Promise.all([
            fs.readFile(path.join(RUNTIME_DIR, BUNDLE_JS), 'utf8'),
            fs.readFile(path.join(RUNTIME_DIR, BUNDLE_CSS), 'utf8'),
        ]);
        return { js, css };
    } catch {
        return null;
    }
}

// Injectable edges, appDryRun-style, so the tests run DB- and browser-free.
function defaultDeps() {
    return {
        readBundle: readRuntimeBundle,
        capture: captureDocument,
        hardTimeoutMs: HARD_TIMEOUT_MS,
        dbQuery: (ownerScope, appId, sql, params) =>
            require('../stores/studioAppDbStore').query(ownerScope, appId, sql, params),
        runDataset: (app, model, ds, viewer, opts) =>
            require('../appStudio/datasetCache').runDataset(app, model, ds, viewer, opts),
        getDataset: (datasetId, appId, ownerId) =>
            require('../stores/studioAppDataStore').getDataset(datasetId, appId, ownerId),
    };
}

function unavailable(reason, code) {
    return { ok: false, unavailable: true, reason, ...(code ? { code } : {}) };
}

/**
 * Render one App Studio screen headless and screenshot it.
 *
 * `input`: `app` is the studio_apps row (data pass skipped without it), `definition` the canonical app
 * definition, `model` the app's data model or null (its `roles` read defensively), `screenId` the screen to
 * render (default: home screen), `asRole` the role to render + read data as (must exist in model.roles),
 * `deps` the injectable edges (tests): readBundle, capture, dbQuery, runDataset, getDataset, hardTimeoutMs,
 * files (the fonts/asset fulfilment, appStudioRenderFiles.mts). `view` is app_screenshot's optional
 * { chrome, state, appearance, hostTheme, nodeId } (appStudioRenderView.mts); absent = the plain screen.
 *
 * @param {{ app?: { id: string, userId: string } | null, definition?: AppDefinition | null,
 *   model?: (Omit<DataModel, 'roles'> & { roles?: unknown }) | null, screenId?: string | null, asRole?: string | null,
 *   viewport?: 'desktop' | 'tablet' | 'mobile' | string | { width: number, height: number },
 *   deps?: Partial<ReturnType<typeof defaultDeps>> & { files?: Parameters<typeof makeFileFulfil>[1] } | null,
 *   journey?: import('./appStudioProbe.mts').ProbeStep[],
 *   view?: Record<string, unknown> | null, code?: Record<string, unknown> | null, viewerId?: string | null }} [input]
 */
async function renderAppScreenshot({ app = null, definition = null, model = null, screenId = null, asRole = null, viewport = 'desktop', deps = null, view: rawView = null, code = null, viewerId = null, journey = [] } = {}) {
    try {
        const d = { ...defaultDeps(), ...(deps || {}) };

        if (!definition || !Array.isArray(definition.screens) || definition.screens.length === 0) {
            return unavailable('the app definition has no screens to render');
        }
        // An explicit screenId must exist — silently falling back to the home
        // screen would hand the model a screenshot of the WRONG screen.
        if (screenId && !definition.screens.some((s) => s && s.id === screenId)) {
            return unavailable(`screen "${screenId}" is not in the app definition`);
        }
        const screen = resolveScreen(definition, screenId);
        if (!screen) return unavailable('the app definition has no screens to render');

        const viewed = rawView ? renderView.resolveRenderView(rawView, definition, screen) : null;
        if (viewed && !viewed.ok) return unavailable(viewed.error, 'bad_view');
        const view = viewed ? viewed.value : null;

        const roles = (model && Array.isArray(model.roles)) ? model.roles : [];
        const role = asRole ? roles.find((r) => r && r.key === asRole) : null;
        if (asRole && !role) {
            return unavailable(`the role "${asRole}" is not defined in the app's data model`);
        }

        const bundle = await d.readBundle();
        if (!bundle || !bundle.js || !bundle.css) {
            return unavailable('the app runtime bundle is not in this build', 'no_renderer');
        }

        // Owner renders as the owner; asRole renders as a synthetic non-owner
        // viewer (the dry-run's probe id), so 'own'-scoped tables truthfully
        // show what a member would see — never the owner's rows.
        const roleArg = asRole || 'owner';
        const currentUser = asRole
            ? { id: ROLE_PROBE_VIEWER_ID, name: (role && role.name) || asRole, email: null, roleKey: asRole }
            : { id: viewerId || (app ? app.userId : null), name: 'App owner', email: null, roleKey: 'owner' }; // viewerId: who asks (a builder reads with their own grade)
        const viewer = { id: currentUser.id, role: roleArg };

        const dataState = await buildDataState({
            definition, model, app, screen, roleArg, viewer, currentUser, deps: d, view,
        });

        const doc = composeRenderDocument({
            // A screenshot is a STILL, so it must not be taken mid-animation.
            // The runtime animates charts in run mode (~1.5s), and the capture
            // settles for a fraction of that — so every chart was photographed
            // part-drawn, with its line stopping two-thirds of the way across.
            // A reviewer then reads a complete series as truncated data and
            // "fixes" a binding that was never broken. Forcing motion off makes
            // the picture agree with the page (viewDefinition; it also applies
            // the view's appearance).
            definition: renderView.viewDefinition(definition, view),
            screenId: screen.id,
            dataState,
            currentUser,
            previewRole: asRole || null,
            // Screenshot mode of the headless entry: query client, assets, shell, start state.
            screenshot: view ? renderView.screenshotPayload(view) : {}, ...(code ? { code } : {}), // code: one code component on its own (code/codeRender.mts)
        }, { hostTheme: view ? view.hostTheme : null });
        const assets = {
            [BUNDLE_JS]: { contentType: 'text/javascript; charset=utf-8', body: bundle.js },
            [BUNDLE_CSS]: { contentType: 'text/css; charset=utf-8', body: bundle.css },
        };
        const vp = resolveViewport(viewport);

        const target = view && (view.nodeId || view.openModal) ? { nodeId: view.nodeId, fullPage: !!view.openModal } : null;
        const fulfil = makeFileFulfil(app && app.id ? app : null, (deps && deps.files) || {});
        const shot = await require('./screenSlots.mts').withScreenSlot(() => withHardTimeout(d.capture({ doc, assets, viewport: vp, fulfil, target, journey: code && !app ? journey : [] }), d.hardTimeoutMs));
        if (!shot || !shot.png) {
            if (shot && shot.mountError) return unavailable(`the screen failed to mount: ${shot.mountError}`, 'mount_failed');
            return unavailable('the browser did not produce a screenshot');
        }

        const { pngBuffer, width, height } = await boundPng(shot.png, vp);
        return {
            ok: true,
            png: pngBuffer,
            dataUrl: `data:image/png;base64,${pngBuffer.toString('base64')}`,
            width,
            height,
            // Diagnostics the caller may relay to the model alongside the image.
            mountError: shot.mountError || null,
            consoleErrors: shot.consoleErrors || [],
            pageErrors: shot.pageErrors || [], frameLog: Array.isArray(shot.frameLog) ? shot.frameLog : [],
            ...(shot.cropNote ? { cropNote: shot.cropNote } : {}), ...(shot.code ? { code: shot.code } : {}),
        };
    } catch (e) {
        const msg = e && e.message ? e.message : String(e);
        return unavailable(`the screenshot could not be rendered: ${msg}`);
    }
}

module.exports = {
    renderAppScreenshot,
    VIEWPORTS,
    // The screen tests' page (appStudioProbe.mts) is drawn with these pieces, handed to it.
    probeScreen: (/** @type {import('./appStudioProbe.mts').ProbeInput} */ input) => require('./appStudioProbe.mts').probeScreen(input, { buildDataState, readRuntimeBundle, resolveViewport, resolveScreen, withHardTimeout, defaultDeps, PREVIEW_ORIGIN, BUNDLE_JS, BUNDLE_CSS }),
    // exposed for tests
    _test: { captureDocument, buildDataState, composeRenderDocument, dataCacheKey, stableStringify, resolveFilters, resolveShape, resolveParams, buildRenderScope, resolveScreen },
};

/** @typedef {import('../appStudio/actionExecutor/shared').DataModel} DataModel */

/** @typedef {import('../appStudio/datasetCache').DatasetViewer} Viewer */

/** @typedef {{ op?: string, value?: unknown, required?: boolean, [k: string]: unknown }} FilterEntry */

/**
 * @typedef {{ kind?: string, datasetId?: string, tableId?: string, filter?: FilterEntry[], sort?: unknown,
 *   limit?: number, groupBy?: Array<{ field?: string, bucket?: string, as?: string }>,
 *   aggregates?: Array<{ fn?: string, field?: string, as?: string }>, [k: string]: unknown }} DataBinding
 */

/** @typedef {{ id?: string, name?: string, [k: string]: unknown }} Screen */

/** @typedef {{ screens?: Screen[], homeScreenId?: string, variables?: Array<{ name?: unknown, type?: unknown, default?: unknown }>, design?: Record<string, unknown>, [k: string]: unknown }} AppDefinition */

/** @typedef {{ id: string, userId: string }} StudioApp */

/** @typedef {{ contentType: string, body: string }} RouteAsset */

/** @typedef {{ width: number, height: number }} Viewport */

/** @typedef {ReturnType<typeof defaultDeps>} RenderDeps */

/** @typedef {{ id: string | null, name: string, email: string | null, roleKey: string }} CurrentUser */

/**
 * @typedef {{ status: string, result: unknown, error: string | null, errorCode: string | null, errorProvider: string | null,
 *   tableId: string | null, datasetId: string | null, connectorId: string | null }} DataEntry
 */
