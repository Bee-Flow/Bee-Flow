// @typecheck
/**
 * App Studio builder tools — read-only inspection: app_dry_run, the
 * app_screenshot visual check, draft reads (app_get_draft, app_find_nodes),
 * the owner's automations (app_list_automations / app_inspect_automation) and
 * the catalog on demand (app_inspect_catalog). None of these mutate the draft.
 */

'use strict';

const { COMPONENT_TYPES, STEP_KINDS } = require('../componentSpecs');
const log = require('../../telemetry/log');
const { pickClosestId } = require('../../utils/closestId.mts');
const { canonicalComponentType } = require('./componentAliases');
const { applyFindNodes } = require('./findNodesTool');
const { INSPECT_CATALOG_MAX_COMPONENTS, INSPECT_CATALOG_MAX_STEPS } = require('./schemas');
const { bestEffort } = require('../../utils/bestEffort');

/**
 * app_dry_run — pre-flight the app read-only (STATIC + DATA + asRole + ACTION
 * passes) so empty-table bindings / empty role views / bad sequence steps
 * surface before app_finalize. Wraps appDryRun.js; NEVER throws (a store/DB
 * failure degrades to a clean tool error the model can act on). Read tool —
 * not in MUTATING_TOOLS, so it neither persists nor emits a draft.
 */
async function applyDryRun(draftWrap, args) {
    const { appDryRun, dryRunFailure } = require('../appDryRun');
    const screenId = typeof args?.screenId === 'string' && args.screenId ? args.screenId : null;
    const asRole = typeof args?.asRole === 'string' && args.asRole ? args.asRole : null;

    // The persisted app row is only needed for the DATA/asRole passes; a
    // never-saved draft still gets the STATIC pass (app stays null → data
    // bindings report skipped:'no_data').
    let app = null;
    if (draftWrap.appId) {
        try {
            const studioAppStore = require('../../stores/studioAppStore');
            app = await studioAppStore.getStudioApp(draftWrap.appId);
        } catch (_) { app = null; }
    }
    try {
        return await appDryRun({
            def: draftWrap.def,
            dataModel: draftWrap.dataModel ?? null,
            datasets: draftWrap.datasetIds || [],
            app,
            appId: draftWrap.appId || null,
            ownerId: draftWrap.userId,
            // Reads are graded for the person the turn runs for (a builder: their own grade).
            viewerId: require('./builderTurnRights.mts').readerOf(draftWrap),
        }, { screenId, asRole });
    } catch (e) {
        return dryRunFailure(e, draftWrap.appId);
    }
}

// ── Visual verification (app_screenshot) ─────────────────────────────

// Each render is a real headless-browser round trip; a turn iterating on
// styling could otherwise spam them and starve the shared browser.
//
// Raised 3 → 8. Three was a diagnosis budget, not a build budget: the honest
// loop is LOOK → change → LOOK AGAIN, which costs two renders per fix, so
// three bought one confirmed fix and half of a second one. A real session ran
// out mid-diagnosis twice, concluded from the un-rechecked half that the
// platform could not do live form binding (it can), and rebuilt a whole app on
// that. Eight is four before/after pairs — enough to diagnose one screen and
// confirm the fix, twice over — and still a hard bound on retry storms, since
// a FAILED render consumes the budget too.
const MAX_SCREENSHOTS_PER_TURN = 8;

// Mirrors services/appStudioRender.js VIEWPORTS. Only the named presets are
// exposed: a free-form {width,height} would let a builder shoot a 1×20000 strip
// and call it a screen.
const SCREENSHOT_VIEWPORTS = new Set(['desktop', 'tablet', 'mobile']);

/**
 * app_screenshot — render one screen of the draft in the shared headless
 * browser (services/appStudioRender) and hand back a PNG of what it actually
 * looks like, with its real data.
 *
 * The result's `content` stays a plain STRING for the model (OpenAI/Mistral
 * reject non-string tool-message content); the image travels on the
 * `_screenshotDataUrl` side channel, which the route turns into an SSE
 * `image` event for the user and — vision-capable models only — a user
 * image message for the model (same split as routes/ai/webpageChat.js).
 * `draftWrap.modelSupportsVision` (set by the route) only steers the wording.
 *
 * The render service is an optional heavyweight edge — the runtime bundle is
 * built from agent-hub and vendored separately — so it is required lazily
 * and every failure mode (missing module, missing bundle, no browser,
 * timeout) degrades to a readable sentence. NEVER throws, never `error`s:
 * a failed screenshot must not derail the build loop.
 */
async function applyAppScreenshot(draftWrap, args) {
    // Screenshots read the PERSISTED app's data; a draft that has never been
    // saved has nothing meaningful to show yet — and the guard keeps the
    // browser edge unreachable until a real build exists.
    if (!draftWrap.appId) {
        return { content: 'No screenshot yet: the draft has not been saved. Build something first — after the first mutation the app persists and screenshots work.' };
    }
    if ((draftWrap._screenshotsThisTurn || 0) >= MAX_SCREENSHOTS_PER_TURN) {
        return { content: `That is all ${MAX_SCREENSHOTS_PER_TURN} screenshots for this turn — the budget refills on the next one, so nothing is lost. Keep building: make the edits you already know you need, and open the next turn by shooting the screen you changed to confirm it.` };
    }

    let renderAppScreenshot;
    try {
        ({ renderAppScreenshot } = require('../../services/appStudioRender'));
    } catch (err) { bestEffort('appStudio/builderTools/inspectionTools:applyAppScreenshot', err); /* not shipped in this build — guard below */ }
    if (typeof renderAppScreenshot !== 'function') {
        return { content: 'Screenshots are not available in this deployment (no render service) — rely on app_dry_run and continue building.' };
    }

    const screenId = typeof args?.screenId === 'string' && args.screenId ? args.screenId : null;
    const asRole = typeof args?.asRole === 'string' && args.asRole ? args.asRole : null;
    // The renderer has always supported three viewports; only the tool schema
    // never exposed one, so a builder could not check a layout at phone width —
    // precisely where a 12-column row wraps badly.
    const viewport = SCREENSHOT_VIEWPORTS.has(args?.viewport) ? args.viewport : 'desktop';
    // chrome, state, appearance, hostTheme, nodeId (screenshotView.mts); none = the plain screen.
    const { screenshotViewArgs, describeScreenshotView } = require('./screenshotView.mts');
    const view = screenshotViewArgs(args);
    const viewText = describeScreenshotView(view);

    // The app row is what lets the render read real table rows (owner id +
    // data scoping) — same lookup as applyDryRun, same tolerance.
    let app = null;
    try {
        const studioAppStore = require('../../stores/studioAppStore');
        app = await studioAppStore.getStudioApp(draftWrap.appId);
    } catch (_) { app = null; }

    draftWrap._screenshotsThisTurn = (draftWrap._screenshotsThisTurn || 0) + 1;
    /** @type {import('../../services/appStudioRender.types').ScreenshotResult} */
    let shot;
    try {
        // With code in apps turned off, the screenshot shows what a viewer gets: no React block drawn.
        const { definitionForViewer } = require('../codePolicy.mts');
        shot = await renderAppScreenshot({
            app,
            definition: await definitionForViewer(draftWrap.def, (app && app.organizationId) || draftWrap.orgId || null),
            model: draftWrap.dataModel ?? null,
            screenId,
            asRole,
            viewport,
            ...(view ? { view } : {}),
            viewerId: require('./builderTurnRights.mts').readerOf(draftWrap),
        });
    } catch (e) {
        // The service contract is "never throws" — this is belt-and-braces.
        shot = { ok: false, reason: /** @type {Error} */ (e).message };
    }
    if (shot && shot.code === 'no_renderer') {
        // Nothing the caller can fix (no runtime bundle in this build): say so, so it skips screenshots.
        return { content: `This server cannot render screenshots (${shot.reason || 'renderer unavailable'}). Do not retry app_screenshot; verify with app_dry_run and app_get_draft instead.` };
    }
    if (!shot || shot.ok !== true || !shot.dataUrl) {
        return { content: `No screenshot: ${(shot && shot.reason) || 'the renderer returned nothing'}. Continue building — only retry after you have fixed the cause.` };
    }

    const rendered = screenId ? (draftWrap.def.screens || []).find((s) => s && s.id === screenId) : null;
    const label = rendered ? `"${rendered.name || rendered.id}"` : 'the home screen';
    const parts = [`Screenshot captured of ${label}${asRole ? ` as role "${asRole}"` : ''} at ${viewport} width (${shot.width}×${shot.height})${viewText ? `, ${viewText}` : ''}.`];
    if (shot.cropNote) parts.push(`Note: ${shot.cropNote}.`);
    if (draftWrap.modelSupportsVision) {
        parts.push('The image follows — actually LOOK at it: rows whose spans wrapped past 12 columns, regions rendered empty because a binding returned no rows, charts with no bars, clipped or overlapping text, cramped spacing. Fix what is wrong before finalizing; then judge it as a designer (one focal point, a visible type scale, depth where it matters, this app rather than a template).');
    } else {
        parts.push('NOTE: your current model cannot see images, so the screenshot was shown to the user in the chat instead. Act on the diagnostics below, or ask the user what they see.');
    }
    if (shot.mountError) parts.push(`Mount error: ${shot.mountError}`);
    const pageErrors = Array.isArray(shot.pageErrors) ? shot.pageErrors : [];
    const consoleErrors = Array.isArray(shot.consoleErrors) ? shot.consoleErrors : [];
    if (pageErrors.length) parts.push(`Runtime errors (${pageErrors.length}):\n- ${pageErrors.join('\n- ')}`);
    if (consoleErrors.length) parts.push(`Console errors (${consoleErrors.length}):\n- ${consoleErrors.join('\n- ')}`);
    // What the React blocks' own code wrote to the console: framed as app data.
    const frameConsole = require('../code/frameConsole.mts').frameConsoleText(shot.frameLog);
    if (frameConsole) parts.push(frameConsole);
    if (!shot.mountError && !pageErrors.length && !consoleErrors.length && !frameConsole) parts.push('No render errors detected.');

    return {
        content: parts.join('\n\n'),
        _screenshotDataUrl: shot.dataUrl,
        _screenshotCaption: `Screenshot · ${rendered ? (rendered.name || rendered.id) : 'Home'}${asRole ? ` · as ${asRole}` : ''}${viewport !== 'desktop' ? ` · ${viewport}` : ''}${viewText ? ` · ${viewText}` : ''}`,
    };
}

// ── Read-only tools ──────────────────────────────────────────────────

const DRAFT_SECTIONS = new Set(['screens', 'actions', 'tables', 'meta']);

function applyGetDraft(draftWrap, args = {}) {
    // Lazy require — builderPrompt also requires componentSpecs; no cycle,
    // but keep the load cost off the module graph until first use.
    const { renderDraftState } = require('../builderPrompt');

    const screenId = typeof args?.screenId === 'string' && args.screenId ? args.screenId : null;
    // A screenId is a screens-only read by definition; asking for one screen and
    // getting the whole action list back is not what the caller meant.
    const section = screenId
        ? 'screens'
        : (DRAFT_SECTIONS.has(args?.section) ? args.section : null);

    if (screenId && !(draftWrap.def?.screens || []).some((s) => s && s.id === screenId)) {
        return {
            error: `No screen ${screenId} in this draft.`,
            _fixHint: `Known screens: ${(draftWrap.def?.screens || []).map((s) => s && s.id).filter(Boolean).join(', ') || '(none)'}.`,
        };
    }

    if (!screenId && !section) return { draft: renderDraftState(draftWrap.def) };

    // The data block is only rendered when the caller asked for it — a plain
    // read keeps its historic shape, and the tables are injected each turn
    // anyway.
    const extras = section === 'tables'
        ? { dataModel: draftWrap.dataModel ?? null, datasets: draftWrap.datasetIds, rowCounts: draftWrap.rowCounts }
        : {};
    /** @type {{ draft: string, customCss?: string, format?: unknown }} */
    const out = { draft: renderDraftState(draftWrap.def, extras, { screenId, section }) };
    // The tree shows the app's stylesheet by size only; the meta read returns it whole, so a
    // change to it starts from what is really there (app_set_theme customCssEdits).
    const css = draftWrap.def?.design?.customCss;
    if (section === 'meta') {
        if (typeof css === 'string' && css) out.customCss = css;
        if (draftWrap.def?.format) out.format = draftWrap.def.format;
    }
    return out;
}

// ── app_inspect_catalog ──────────────────────────────────────────────

/**
 * The full catalog entry of named component types and step kinds.
 *
 * The small band's system prompt carries the COMPACT catalog — one line per
 * type, the common step kinds only (builderPrompt/catalogRender.js) — so a
 * builder that reaches for a rarer prop (data_grid's groupBy, a kanban's
 * swimlanes, request_approval's whole field list) reads it here, in one
 * call, before it writes the entry. Names are answered by the same renderer
 * the full prompt uses, so there is one catalog, served two ways. Read-only,
 * total: an unknown name is answered with a did-you-mean, never an error
 * that costs the round — unless nothing at all was asked for.
 */
function applyInspectCatalog(args) {
    const names = (v) => (Array.isArray(v) ? v : (typeof v === 'string' && v.trim() ? [v] : []))
        .map((x) => String(x || '').trim()).filter(Boolean);
    // Duplicates collapse; unknown names are answered but do not use up the cap.
    const components = [...new Set(names(args?.components))];
    const steps = [...new Set(names(args?.steps))];
    // The extension tier (entries marked since 3, which the prompt only indexes): by name or by family.
    const extensionNames = [...new Set(names(args?.extensions))];
    const family = typeof args?.family === 'string' ? args.family.trim() : '';
    // Topics (builderPrompt/catalogTopics.mts) ride the two name lists as "topic:<name>".
    const { inspectTopics, isTopicName, describeTopics } = require('../builderPrompt/catalogTopics.mts');
    const topics = inspectTopics([...components, ...steps, ...names(args?.topics).map((t) => (isTopicName(t) ? t : `topic:${t}`))]);
    for (const list of [components, steps]) list.splice(0, list.length, ...list.filter((n) => !isTopicName(n)));
    const askedTopics = Object.keys(topics.topics).length + topics.unknown.length;
    if (!components.length && !steps.length && !extensionNames.length && !family && !askedTopics) {
        return {
            error: 'Name at least one component type in `components` or one step kind in `steps`.',
            _fixHint: `e.g. { components: ["data_grid", "kanban"], steps: ["request_approval"] }. Types: ${COMPONENT_TYPES.join(', ')}. Step kinds: ${STEP_KINDS.join(', ')}. Topics, asked as "topic:<name>" in either list: ${describeTopics()}.`,
        };
    }
    const { renderComponentEntry, renderStepEntry } = require('../builderPrompt/catalogRender');
    const { inspectExtensions } = require('../builderPrompt/extensionIndex.mts');
    const extensions = inspectExtensions(extensionNames, family);
    /** @type {{ components?: Record<string, string>, steps?: Record<string, string>, extensions?: Record<string, string>, topics?: Record<string, string>, _hints?: string[], unknown?: string[], note?: string }} */
    const out = { components: {}, steps: {}, ...(Object.keys(extensions.entries).length ? { extensions: extensions.entries } : {}), ...(Object.keys(topics.topics).length ? { topics: topics.topics } : {}) };
    const unknown = [...extensions.unknown, ...topics.unknown];
    /** @type {string[]} */
    const skipped = [];
    /** @type {string[]} */
    const aliased = [];
    let answeredComponents = 0;
    for (const type of components) {
        if (answeredComponents >= INSPECT_CATALOG_MAX_COMPONENTS) { skipped.push(type); continue; }
        // The same reading app_add_components gives a name: "data grid" is
        // data_grid, "datatable" too. Answered under the real type — the
        // did-you-mean is for what does not resolve at all (otherwise
        // "datatable" was steered to `table`, the static one, while the
        // add tool would have built a data_grid).
        const canon = canonicalComponentType(type) || type;
        const entry = renderComponentEntry(canon);
        if (entry) {
            answeredComponents += 1;
            out.components[canon] = entry;
            if (canon !== type) aliased.push(`"${type}" is ${canon}`);
            continue;
        }
        const near = pickClosestId(type, COMPONENT_TYPES);
        unknown.push(`${type} is not a component type${near ? ` — did you mean "${near}"?` : ''}`);
    }
    let answeredSteps = 0;
    for (const kind of steps) {
        if (answeredSteps >= INSPECT_CATALOG_MAX_STEPS) { skipped.push(kind); continue; }
        const entry = renderStepEntry(kind);
        if (entry) { answeredSteps += 1; out.steps[kind] = entry; continue; }
        const near = pickClosestId(kind, STEP_KINDS);
        unknown.push(`${kind} is not a step kind${near ? ` — did you mean "${near}"?` : ''}`);
    }
    if (!Object.keys(out.components).length) delete out.components;
    if (!Object.keys(out.steps).length) delete out.steps;
    if (aliased.length) out._hints = [`Read as the catalog's own type: ${aliased.join(', ')} — use the real type name in app_add_components.`];
    if (unknown.length) out.unknown = unknown;
    const notes = [...(skipped.length ? [`Only the first ${INSPECT_CATALOG_MAX_COMPONENTS} component types and ${INSPECT_CATALOG_MAX_STEPS} step kinds per call are answered — ask again for: ${skipped.join(', ')}.`] : []), ...extensions.notes];
    if (notes.length) out.note = notes.join(' ');
    return out;
}

/** Compact list row for one automation (shared by list + inspect). */
function automationSummaryRow(a) {
    const trigger = a?.definition?.trigger || {};
    const kind = trigger.kind || a.triggerType || 'manual';
    const row = {
        id: a.id,
        title: a.title,
        description: typeof a.description === 'string' ? a.description.slice(0, 200) : '',
        isActive: !!a.isActive,
        trigger: kind,
    };
    if (kind === 'agent_call') {
        const props = trigger.parametersSchema?.properties;
        row.params = props && typeof props === 'object' ? Object.keys(props) : [];
    }
    return row;
}

const MAX_LISTED_AUTOMATIONS = 30;

async function applyListAutomations(draftWrap, args = {}) {
    const automationStore = require('../../stores/automationStore');
    let rows = [];
    try {
        rows = await automationStore.getAutomationsForUser(draftWrap.userId);
    } catch (e) {
        log.warn('app_list_automations failed', { error: /** @type {Error} */ (e).message });
        return { error: "Could not list the owner's automations right now." };
    }
    const query = typeof args?.query === 'string' ? args.query.trim().toLowerCase() : '';
    const matching = (rows || []).filter((a) => !query
        || String(a.title || '').toLowerCase().includes(query)
        || String(a.description || '').toLowerCase().includes(query));
    const limit = Math.min(Math.max(parseInt(args?.limit, 10) || MAX_LISTED_AUTOMATIONS, 1), 100);
    const automations = matching.slice(0, limit).map(automationSummaryRow);
    return {
        automations,
        ...(matching.length > automations.length ? { total: matching.length, truncated: `Showing ${automations.length} of ${matching.length}; narrow with query or raise limit (max 100).` } : {}),
        note: automations.length
            ? 'Wire one via app_set_action { action: { kind:"run_automation", automationId:"<id>", inputMapping:{…} } }. `params` are the input names to map.'
            : 'The owner has no automations yet — run_automation actions can ship with automationId:null and be connected later.',
    };
}

async function applyInspectAutomation(draftWrap, args) {
    const automationId = typeof args?.automationId === 'string' ? args.automationId : null;
    if (!automationId) return { error: 'automationId is required.' };
    const automationStore = require('../../stores/automationStore');
    let a = null;
    try {
        a = await automationStore.getAutomation(automationId);
    } catch (e) {
        log.warn('app_inspect_automation failed', { error: /** @type {Error} */ (e).message });
        return { error: 'Could not inspect the automation right now.' };
    }
    if (!a || a.userId !== draftWrap.userId) {
        return { error: `No automation "${automationId}" found for the app owner. Call app_list_automations for the real ids.` };
    }
    const row = automationSummaryRow(a);
    const trigger = a?.definition?.trigger || {};
    /** @type {Record<string, any>} */
    const detail = { ...row };
    if (trigger.kind === 'agent_call' && trigger.parametersSchema && typeof trigger.parametersSchema === 'object') {
        detail.parametersSchema = trigger.parametersSchema;
    } else if (trigger.kind === 'schedule' && trigger.schedule) {
        detail.schedule = trigger.schedule;
    }
    return { automation: detail };
}

module.exports = {
    applyDryRun,
    applyFindNodes,
    applyAppScreenshot,
    applyGetDraft,
    applyInspectCatalog,
    applyListAutomations,
    applyInspectAutomation,
    // internals re-exported through ../builderTools.js _test
    automationSummaryRow,
    MAX_SCREENSHOTS_PER_TURN,
};
