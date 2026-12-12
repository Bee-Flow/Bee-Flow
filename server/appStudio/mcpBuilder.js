// @typecheck
/**
 * App Studio over MCP — tool surface, draft loading and dispatch.
 *
 * WHY THIS EXISTS
 * ---------------
 * A new App Studio app could be authored two ways until now: by talking to the
 * in-product builder agent (routes/ai/appStudioBuilder.js), or by writing a
 * template module into appStudio/templates/ — which is baked into the API image
 * by `COPY . .` (server/Dockerfile), so every iteration on a customer app meant
 * edit → rebuild → push → redeploy. This module is the third way: the SAME
 * builder toolset, spoken over MCP, so an external coding agent (Claude Code in
 * VS Code) edits apps live in a running instance. Nothing is baked in and the
 * image never has to change again.
 *
 * IT IS THE SAME TOOLS, DELIBERATELY
 * ----------------------------------
 * Every mutation still goes through builderTools.applyToolCall → definitionOps
 * → canonicalizeAppDefinition → persistDraft (CAS). No second write path, no
 * second validator, no "import a definition blob" back door: an app built from
 * VS Code is byte-identical in provenance to one built in the product, and any
 * repair the canonicalizer makes comes back as `_hints` exactly as it does for
 * the in-product agent.
 *
 * STATELESS, ONE APP PER CALL
 * ---------------------------
 * The in-product builder holds one draftWrap for a whole SSE turn. MCP has no
 * turn — each tools/call is its own HTTP request — so the draft is re-read from
 * the store on every call and `appId` is a REQUIRED argument on every app_*
 * tool. That is not a limitation to work around: it means a browser tab open on
 * the same app cannot silently lose work (persistDraft's CAS sees the newer
 * version and reports a conflict) and there is no server-side session to expire
 * mid-build.
 *
 * GATING — see routes/mcpStudio.js for the mount. This module is inert unless
 * STUDIO_MCP_ENABLED=1: isEnabled() is the single predicate both the route and
 * the tests read.
 */

'use strict';

const {
    TOOL_SCHEMAS,
    MUTATING_TOOLS,
    DATA_MODEL_TOOLS,
    savesDraftAfter, applyToolCall,
    persistDraft,
} = require('./builderTools');
const { canonicalizeAppDefinition } = require('./canonicalize');
const { emptyDefinition } = require('./componentSpecs');
const log = require('../telemetry/log');
const { STUDIO_TOOLS } = require('./mcpStudioTools');

// ── The gate ────────────────────────────────────────────────────────────────
//
// Module-local predicate + conditional mount, the house pattern (compare
// services/webpageRuntimeManager.js isEnabled() / index.js). Strict '1' rather
// than a truthiness helper: this endpoint writes to a user's apps with a static
// token, so it should be switched on by someone who meant to, not by an empty
// string or a stray "false" that a tolerant parser waves through.

function isEnabled() {
    return process.env.STUDIO_MCP_ENABLED === '1';
}

// ── Tool surface ────────────────────────────────────────────────────────────

/**
 * Tools that exist only for the in-product conversational builder:
 * app_propose_plan is COMPLETED by the SSE route (it mints a planId, strips the
 * echoed plan and ends the turn) and app_mark_phase drives a progress bar and a
 * revert checkpoint. Neither has a counterpart here, and advertising a tool
 * whose other half lives in a route this endpoint never runs would teach the
 * client a protocol nothing implements.
 */
const ROUTE_ONLY_TOOLS = new Set(['app_propose_plan', 'app_mark_phase', ...require('./builderTools/toolRegistry.mts').mcpExcludedToolNames()]); // + registry tools with mcp: false

/** Tools that need no app to act on — the entry points. */
const APPLESS_TOOLS = new Set(['studio_get_guide', 'studio_list_apps', 'studio_create_app']);

const APP_ID_PROP = {
    type: 'string',
    description: 'The app to act on (app_… id from studio_list_apps or studio_create_app). Required on every app_* tool: each call is independent and re-reads the app from the database.',
};

/**
 * MCP tool descriptor from an OpenAI-shaped function definition, with `appId`
 * spliced into the schema.
 *
 * TOOL_SCHEMAS is a module constant that the in-product builder sends to the
 * model on every turn, and its byte-stability is load-bearing for prompt
 * caching (schemas.js says so at the top). So this COPIES — appId goes into a
 * fresh properties object and a fresh required array. Mutating the shared
 * schema here would silently change the cache key of every builder turn on the
 * instance the moment someone enabled MCP.
 */
function toMcpTool(fn) {
    const params = (fn.parameters && typeof fn.parameters === 'object') ? fn.parameters : { type: 'object' };
    const needsApp = !APPLESS_TOOLS.has(fn.name);
    const properties = needsApp
        ? { appId: APP_ID_PROP, ...(params.properties || {}) }
        : { ...(params.properties || {}) };
    const required = needsApp
        ? ['appId', ...(Array.isArray(params.required) ? params.required : [])]
        : (Array.isArray(params.required) ? [...params.required] : []);

    // Writes are the ones a client should be able to confirm before running.
    // Derived from the same two sets the route persists on, so a tool that
    // starts mutating cannot keep advertising itself as read-only by omission.
    // app_save_as_template writes to studio_app_templates rather than to the
    // app, so it is deliberately NOT in MUTATING_TOOLS (nothing to persist) —
    // but it does create a row somebody else can install, which is exactly the
    // kind of call a client should be able to confirm.
    const writes = MUTATING_TOOLS.has(fn.name)
        || DATA_MODEL_TOOLS.has(fn.name)
        || fn.name === 'app_finalize'
        || fn.name === 'app_apply_template'
        || fn.name === 'app_save_as_template'
        || fn.name === 'studio_create_app'
        // Not a definition edit, but with dryRun false it writes records and makes files.
        // A saved test is a row of its own; a test run spends AI budget and writes its status.
        || ['app_run_action', 'app_save_test', 'app_upsert_test', 'app_run_tests', 'app_propose_expectation', 'app_propose_baseline'].includes(fn.name);

    // Spread the source schema so sibling JSON Schema keys survive, then set
    // the two we own. `required` is deleted rather than left when empty: a
    // stale required array inherited from the spread would demand fields this
    // envelope had just stripped.
    const inputSchema = { ...params, type: 'object', properties };
    if (required.length) inputSchema.required = required;
    else delete inputSchema.required;

    return {
        name: fn.name,
        description: fn.name === 'app_set_plan'
            ? 'Optional. Over MCP this is a no-op that returns ok: nothing is displayed and the app is not changed. Keep your own to-do list; you may skip this tool.'
            : (fn.description || ''),
        inputSchema,
        annotations: {
            title: fn.name,
            readOnlyHint: !writes,
            // Nothing here deletes an app; the destructive tools remove a
            // screen/node/table INSIDE one. Honest either way: a client that
            // confirms destructive calls should confirm those.
            destructiveHint: writes && /remove|delete/.test(fn.name),
        },
    };
}

/** The advertised tool list. Pure — no I/O, safe to call per request. */
function buildToolList() {
    const builder = TOOL_SCHEMAS
        .map((t) => t.function)
        .filter((fn) => fn && !ROUTE_ONLY_TOOLS.has(fn.name));
    return [...STUDIO_TOOLS, ...builder].map(toMcpTool);
}

const TOOL_NAMES = new Set([
    ...STUDIO_TOOLS.map((t) => t.name),
    ...TOOL_SCHEMAS.map((t) => t.function?.name).filter((n) => n && !ROUTE_ONLY_TOOLS.has(n)),
]);

const { SHOT_WINDOW_MS, SHOT_MAX_PER_WINDOW, takeScreenshotBudget, _shotBudget } = require('./mcpScreenshotBudget');

// ── Draft loading ───────────────────────────────────────────────────────────

/** Row counts keyed by table id (the store may key either id or key). */
function normalizeRowCounts(dataModel, counts) {
    const out = {};
    const c = (counts && typeof counts === 'object') ? counts : {};
    for (const t of (dataModel && Array.isArray(dataModel.tables)) ? dataModel.tables : []) {
        if (!t || typeof t.id !== 'string') continue;
        const n = c[t.id] !== undefined ? c[t.id] : c[t.key];
        if (n !== undefined) out[t.id] = Math.max(0, parseInt(n, 10) || 0);
    }
    return out;
}

/**
 * Build the draftWrap for one call. Mirrors routes/ai/appStudioBuilder.js's
 * per-turn load: canonical definition + the data side (model, version, row
 * counts, dataset ids) that the data tools mutate through CAS and that
 * app_finalize's data-reference checks read.
 *
 * Ownership is checked with canWriteStudioApp — the same predicate the REST
 * routes use — so a token can only reach apps its user could edit in the UI.
 */
async function loadDraft(appId, userId) {
    const studioAppStore = require('../stores/studioAppStore');
    const studioAppDataStore = require('../stores/studioAppDataStore');

    const app = await studioAppStore.getStudioApp(appId);
    // A builder of the app is told plainly that only the owner builds over MCP (./mcpOwnerOnly.mts).
    const notOwner = await require('./mcpOwnerOnly.mts').notOwnerRefusal(app, appId, userId);
    if (notOwner || !app) return { error: notOwner };

    const { def, refused } = canonicalizeAppDefinition(
        app.definition && Object.keys(app.definition).length ? app.definition : emptyDefinition(app.name),
    );
    if (refused) return { error: require('./schemaSince.mts').schemaNewerMessage(app.definition) };

    const fromCard = require('./builderTools/cardMeta.mts').startFromCard(def, app); // the card's name is the person's (cardMeta.mts)
    const draftWrap = {
        userId,
        orgId: app.organizationId || null,
        appId: app.id,
        version: app.definitionVersion,
        // Distinct prefix so a build driven from an editor is identifiable in logs next to the in-product `as_…` sessions.
        builderSessionId: `mcp_${app.id}`,
        def: fromCard.def, _syncedMetaKey: fromCard._syncedMetaKey,
        // app_screenshot words its result differently for a blind model. The
        // caller here is a coding agent that is shown the image content block,
        // so it is told to actually look at it.
        modelSupportsVision: true,
    };

    // Best-effort, exactly as the SSE route: on a store error the data fields
    // stay unset and validate.js skips the data-reference checks for this call
    // rather than failing the whole build.
    try {
        const dataMeta = await studioAppDataStore.getDataModel(appId, userId);
        draftWrap.dataModel = dataMeta?.model ?? null;
        draftWrap.dataModelVersion = dataMeta?.modelVersion ?? 0;
        draftWrap.rowCounts = normalizeRowCounts(draftWrap.dataModel, dataMeta?.rowCounts);
        const datasets = await studioAppDataStore.listDatasets(appId, userId);
        draftWrap.datasetIds = (datasets || []).map((d) => require('./datasetParams.mts').datasetEntry(d));
        // Linked tables keep their rows outside the app: without their live
        // counts the data model printed rows=0 for them.
        await require('./linkedTables').attachLinkedTables(draftWrap, userId);
    } catch (e) {
        log.warn(`[studio-mcp] data-model load failed for ${appId} (checks skipped): ${e.message}`);
    }

    return { draftWrap };
}

// ── The MCP-only tools ──────────────────────────────────────────────────────

async function runGetGuide() {
    const { buildSystemPrompt } = require('./builderPrompt');
    const { MCP_GUIDE_SECTIONS } = require('./mcpGuide/appendix.mts');
    // The preamble says where this surface differs; toolset 'full' is the menu this endpoint
    // advertises; MCP-only sections come last. The in-product prompt itself is unchanged.
    return { guide: [require('./mcpGuide/preamble.mts').MCP_GUIDE_PREAMBLE, buildSystemPrompt({ toolset: 'full' }), ...MCP_GUIDE_SECTIONS].join('\n\n') };
}

const { runListApps } = require('./mcpListApps.mts');

async function runCreateApp(userId, args) {
    const name = typeof args?.name === 'string' ? args.name.trim() : '';
    if (!name) return { error: 'A name is required to create an app.' };

    // orgId stays null: persistDraft backfills it from the user record when a
    // draft has none (the same reason the automation builder does — a row
    // created with organization_id NULL bypasses org-scoped gates later). No
    // session on this path means no better source, and duplicating the lookup
    // here would just be a second place to get it wrong.
    const draftWrap = {
        userId,
        orgId: null,
        appId: null,
        version: null,
        builderSessionId: `mcp_new_${Date.now().toString(36)}`,
        def: emptyDefinition(name),
        modelSupportsVision: true,
        dataModel: null,
        dataModelVersion: 0,
        rowCounts: {},
        datasetIds: [],
    };

    // Go through the ordinary meta tool so name/description/icon are validated
    // and clamped the one way, then persist to mint the row (persistDraft
    // creates when appId is null — the same first-mutation path the in-product
    // builder takes).
    const meta = await applyToolCall('app_set_meta', {
        name,
        ...(typeof args?.description === 'string' ? { description: args.description } : {}),
        ...(typeof args?.icon === 'string' ? { icon: args.icon } : {}),
    }, draftWrap);
    if (meta && meta.error) return meta;

    const persisted = await persistDraft(draftWrap);
    if (persisted.error) return persisted;

    if (typeof args?.templateId === 'string' && args.templateId) {
        const applied = await applyToolCall('app_apply_template', { templateId: args.templateId }, draftWrap);
        if (applied && applied.error) {
            // The app exists — say so, so the caller edits it rather than
            // creating a second one on retry.
            return { appId: draftWrap.appId, version: draftWrap.version, templateError: applied.error };
        }
        return { appId: draftWrap.appId, version: draftWrap.version, template: applied };
    }

    return {
        appId: draftWrap.appId,
        version: draftWrap.version,
        name: draftWrap.def.meta?.name || name,
        next: 'Call studio_get_guide if you have not yet, then build with app_upsert_table / app_add_screen / app_add_components, and verify with app_dry_run and app_screenshot before app_finalize.',
    };
}

// ── Dispatch ────────────────────────────────────────────────────────────────

/**
 * Run one MCP tool call. Returns `{ result }` — a plain JSON-able report — plus
 * an optional `image` ({ data, mimeType, caption }) for app_screenshot and an
 * optional `text` that replaces the JSON serialisation of the result. Never
 * throws: a rejected call comes back as { error, _fixHint } like every other
 * builder tool result, because a coding agent recovers from a described error
 * and cannot recover from a transport-level exception.
 */
async function callTool(name, rawArgs, { userId }) {
    if (!TOOL_NAMES.has(name)) {
        return { result: { error: `Unknown tool: ${name}` } };
    }

    const args = (rawArgs && typeof rawArgs === 'object') ? { ...rawArgs } : {};

    if (name === 'studio_get_guide') {
        const result = await runGetGuide();
        // 68kb of prose, and JSON.stringify would ship it as one escaped
        // string with every newline as \n — technically readable, painful to
        // actually read. It is documentation: send it as text.
        return { result, text: result.guide };
    }
    if (name === 'studio_list_apps') return { result: await runListApps(userId) };
    if (name === 'studio_create_app') return { result: await runCreateApp(userId, args) };

    const appId = typeof args.appId === 'string' ? args.appId.trim() : '';
    delete args.appId; // never reaches the builder tool — it is our envelope
    if (!appId) {
        return { result: { error: `${name} needs an appId. Call studio_list_apps to find one, or studio_create_app to make one.` } };
    }

    if ((name === 'app_screenshot' || name === 'app_code_render') && !takeScreenshotBudget(userId)) { // one headless browser, one budget
        return {
            result: {
                content: `Screenshot budget spent (${SHOT_MAX_PER_WINDOW} per ${SHOT_WINDOW_MS / 60000} minutes). Each render is a headless browser page. Keep building from app_dry_run's findings; the budget refills.`,
            },
        };
    }

    // Tools that never build a draft (run an action, the run log, table jobs, saved tests): each
    // keeps its own access rule (mcpDraftlessTools.mts) and skips loadDraft/applyToolCall/persistDraft.
    const draftless = require('./mcpDraftlessTools.mts');
    if (draftless.isDraftlessTool(name)) return { result: await draftless.callDraftlessTool(name, args, appId, userId) };

    // The checklist lives in the in-product builder chat; over MCP nothing renders it and the app is untouched.
    // The guide still has the agent send it with its first build call: a success, not a failed build step.
    if (name === 'app_set_plan') {
        return { result: { ok: true, note: 'Noted. Over MCP the checklist is not displayed anywhere and the app is unchanged; keep your own to-do list.' } };
    }

    const loaded = await loadDraft(appId, userId);
    if (loaded.error) return { result: { error: loaded.error } };
    const { draftWrap } = loaded;

    // A call that waits for a person in the product has no confirmation card over MCP: refused (warehouse/heldSources.mts).
    const waits = require('./warehouse/heldSources.mts').mcpConfirmRefusal(name, args, draftWrap); if (waits) return { result: waits };

    // A write that leaves the definition exactly as it was must not save: the
    // CAS save bumps the version, and a caller that sees the number move
    // believes something changed. Compared as JSON, before vs after the tool.
    const defBefore = MUTATING_TOOLS.has(name) && !DATA_MODEL_TOOLS.has(name) ? JSON.stringify(draftWrap.def) : null;
    const widened = require('./codeReachPolicy.mts').guardCodeWidening(name, args, draftWrap); // no card here: refused
    // The span below holds the screenshot data-URL regex: linear, and it reads our own render, never caller input.
    // nosemgrep: ajinabraham.njsscan.dos.regex_dos.regex_dos
    const result = await applyToolCall(name, args, draftWrap);
    const refused = widened(result); if (refused) return { result: refused };
    const ok = !(result && typeof result === 'object' && result.error);

    if (ok && defBefore !== null && JSON.stringify(draftWrap.def) === defBefore) {
        return {
            result: {
                ...result,
                changed: false,
                note: 'No change: the app already had these values, so nothing was saved and the version stays the same.',
                appId: draftWrap.appId,
                version: draftWrap.version,
            },
        };
    }

    // Persist on the SSE route's condition (savesDraftAfter: a rows-only tool such as
    // app_run_derive saves nothing, its loaded definition may be stale; data tools and
    // app_finalize/app_apply_template persisted themselves, a second CAS save would fight them).
    // A save that found a newer version applies this call again on it (the answer then says so in
    // _hints), or stops and keeps the newer version.
    /** @type {string[]} */
    let rebaseNote = [];
    if (ok && savesDraftAfter(name)) {
        const persisted = await persistDraft(draftWrap);
        if (persisted.error) {
            return {
                result: {
                    error: persisted.error,
                    _fixHint: 'The app changed underneath this call — most likely the App Studio editor is open on it in a browser. Re-read with app_get_draft and re-apply.',
                },
            };
        }
        rebaseNote = require('./builderTools/definitionRebase.mts').rebaseHints(persisted);
    }

    // The PNG must not be stringified into the text payload: a base64 data URL
    // of a full screen is hundreds of KB of useless tokens. Lift it out into a
    // real MCP image block and strip the private fields from the report.
    let image = null;
    let payload = result;
    if ((name === 'app_screenshot' || name === 'app_code_render') && result && typeof result === 'object' && result._screenshotDataUrl) {
        const m = /^data:([^;]+);base64,(.+)$/s.exec(result._screenshotDataUrl);
        if (m) image = { mimeType: m[1], data: m[2], caption: result._screenshotCaption || 'Screenshot' };
        const { _screenshotDataUrl, _screenshotCaption, ...rest } = result;
        payload = rest;
    }

    // Echo the version every call so the caller can see its writes landing and
    // spot a conflicting editor immediately.
    if (ok && payload && typeof payload === 'object' && !Array.isArray(payload)) {
        const hints = rebaseNote.length ? { _hints: [...(Array.isArray(payload._hints) ? payload._hints : []), ...rebaseNote] } : {};
        payload = { ...payload, appId: draftWrap.appId, version: draftWrap.version, ...hints };
    }

    return { result: payload, image };
}

module.exports = {
    isEnabled,
    buildToolList,
    callTool,
    loadDraft,
    normalizeRowCounts,
    TOOL_NAMES,
    ROUTE_ONLY_TOOLS,
    APPLESS_TOOLS,
    _test: { toMcpTool, takeScreenshotBudget, SHOT_MAX_PER_WINDOW, _shotBudget },
};

/** @typedef {import('./builderTools').BuilderDraft} BuilderDraft */
