/**
 * App Studio action-run bridge — security model + run semantics.
 *
 * Exercises the real Express router with stubbed stores/runner via the
 * require-cache trick (same as automation.ratelimit.test.js) and a stubbed
 * req/res dispatch harness — no HTTP listener, no DB. body-parser 2.x skips
 * stream reads when there's no content-length header, so preset req.body
 * objects flow through the full middleware chain untouched.
 *
 * Run: cd server && node --test routes/studioAppsRun.test.js
 */

const test = require('node:test');
const assert = require('node:assert');

// Env knobs must be set before the router loads — read into module constants.
// A tiny sync-wait keeps the timeout→202 test fast; instantly-resolving runner
// mocks still win the race (microtask vs timer).
process.env.STUDIO_APP_ACTION_WAIT_MS = '60';

// ── Require-cache stubs (before the router loads) ──────────────────────────
function stub(path, exports) {
    const filename = require.resolve(path);
    require.cache[filename] = { id: filename, filename, loaded: true, exports };
}

const { apps, automations, OWNER, ORG, RUN_ACTION, actionRun, defWithActions, makeApp, makeAutomation, canReadStudioApp } = require('./studioAppsRun.testkit');
const runsById = new Map();
const stepsByRun = new Map();
const usageEntries = [];
const runnerCalls = [];
// Per-test override; default = instant success.
let runnerImpl = async () => ({ id: 'run-default', status: 'success', output: null, error: null });

stub('../stores/studioAppStore', {
    getStudioApp: async (id) => apps.get(id) || null,
    canReadStudioApp,
    // The project-widened predicate, same shape as the real store's: consulted
    // only after the sync one says no, publication still required, membership
    // from projectRoles. Every fixture that sets no projectId gets the sync
    // answer, which is what the real store returns for project_id NULL.
    canReadStudioAppAsync: async (app, userId, groups = [], orgIds = []) => {
        if (canReadStudioApp(app, userId, groups, orgIds)) return true;
        if (!app || !app.projectId || !userId || !app.isPublished) return false;
        return !!projectRoles[`${userId}:${app.projectId}`];
    },
});

// `${userId}:${projectId}` → role. The Solution-membership stand-in.
const projectRoles = {};
stub('../stores/automationStore', {
    getAutomation: async (id) => automations.get(id) || null,
    getRun: async (id) => runsById.get(id) || null,
    getRunsInChain: async (id) => Array.from(runsById.values()).filter(run => (run.rootRunId || run.id) === (runsById.get(id)?.rootRunId || id)),
    getRunSteps: async (id) => stepsByRun.get(id) || [],
});
stub('../stores/usageStore', {
    logUsage: async (entry) => { usageEntries.push(entry); },
});
// requireAuth (auth/permissions) verifies the session user still exists.
stub('../stores/userStore', {
    getUser: async (id) => ({ id, organizationId: ORG }),
    touchLastSeen: async () => {},
});
stub('../auth/audience', {
    // The harness plants the audience on the request; the real resolver hits
    // the user store + org membership tables.
    resolveAudienceContext: async (req) => ({
        userId: req.session?.user?.id || null,
        orgIds: new Set(req._testOrgIds || []),
        userGroups: req._testGroups || [],
    }),
});
stub('../core/automationRunner', {
    executeAutomation: async (automation, opts) => {
        runnerCalls.push({ automation, opts });
        return runnerImpl(automation, opts);
    },
});

// ── /step endpoint collaborators ────────────────────────────────────────────
// The data model is opaque to the route (it just threads it to the executor);
// resolveViewerRole + executeDataStep are stubbed so the route's step
// resolution / kind enforcement / owner-run wiring is what's under test.
const DATA_MODEL = { modelVersion: 1, tables: [{ id: 'tbl_x', key: 'notes', fields: [], access: { default: 'app', roles: {}, rowFilters: {} } }] };
const stepCalls = [];
let stepResult = { ok: true, result: { id: 'rec_new' } };

stub('../stores/studioAppDataStore', {
    getDataModel: async (appId, ownerId) => ({ appId, ownerUserId: ownerId, model: DATA_MODEL, modelVersion: 1 }),
    getMemberRole: async () => null,
});
// Load-time dep of the real actionExecutor (via studioAppQuota) — never
// called here because executeDataStep is patched below.
stub('../stores/studioAppDbStore', {});
stub('../appStudio/rlsGateway', {
    // Owner → 'owner'; any other visible viewer → 'member'. Enough for the
    // route to build ctx.role and pass it to the executor.
    resolveViewerRole: async (app, viewerId) => (app.userId === viewerId ? 'owner' : 'member'),
});

// The REAL actionExecutor is loaded — the route imports its SHARED
// resolveInputs/deriveFinalOutput (Wave 2C dedup), so the input-mapping and
// output-derivation tests below exercise the single implementation. Only
// executeDataStep is patched, so the /step tests observe the route's wiring
// (step resolution, kind enforcement, owner-run) rather than the executor.
const actionExecutor = require('../appStudio/actionExecutor');
actionExecutor.executeDataStep = async (app, model, step, ctx) => {
    stepCalls.push({ app, model, step, ctx });
    return stepResult;
};

const router = require('./studioAppsRun');

// ── Dispatch harness ────────────────────────────────────────────────────────
function dispatch({ method = 'POST', url, user = 'viewer-1', userOrgId = null, orgIds = [], groups = [], body, query = {} }) {
    return new Promise((resolve, reject) => {
        const req = {
            method, url, query,
            ip: '203.0.113.1',
            headers: {},
            session: user ? { isAuthenticated: true, user: { id: user, organizationId: userOrgId } } : null,
            _testOrgIds: orgIds,
            _testGroups: groups,
            get(name) { return this.headers[String(name).toLowerCase()]; },
        };
        if (body !== undefined) req.body = body;
        const res = {
            statusCode: 200,
            headers: {},
            body: undefined,
            set(k, v) { this.headers[String(k).toLowerCase()] = v; return this; },
            setHeader(k, v) { this.headers[String(k).toLowerCase()] = v; },
            getHeader(k) { return this.headers[String(k).toLowerCase()]; },
            status(c) { this.statusCode = c; return this; },
            json(b) { this.body = b; resolve(this); return this; },
            send(b) { this.body = b; resolve(this); return this; },
            end() { resolve(this); return this; },
        };
        router(req, res, (err) => reject(err || new Error(`fell through router: ${method} ${url}`)));
    });
}

// ── Fixtures ────────────────────────────────────────────────────────────────
test.beforeEach(() => {
    runnerCalls.length = 0;
    usageEntries.length = 0;
    stepCalls.length = 0;
    stepResult = { ok: true, result: { id: 'rec_new' } };
    runnerImpl = async () => ({ id: 'run-default', status: 'success', output: null, error: null });
});

// ── Action resolution ───────────────────────────────────────────────────────

test('unknown actionId answers 404', async () => {
    const app = makeApp({ actionsPub: { act1: RUN_ACTION } });
    const r = await dispatch({ url: `/${app.id}/actions/nope/run`, orgIds: [ORG], body: {} });
    assert.strictEqual(r.statusCode, 404);
    assert.strictEqual(runnerCalls.length, 0);
});

test('non-run_automation action (navigate) answers 404', async () => {
    const app = makeApp({ actionsPub: { go: { kind: 'navigate', screenId: 's2' } } });
    const r = await dispatch({ url: `/${app.id}/actions/go/run`, orgIds: [ORG], body: {} });
    assert.strictEqual(r.statusCode, 404);
    assert.strictEqual(runnerCalls.length, 0);
});

// ── Visibility gate ─────────────────────────────────────────────────────────

test('unpublished app + non-owner answers 404 (no existence leak)', async () => {
    const app = makeApp({ published: false, actionsPub: { act1: RUN_ACTION }, actionsDraft: { act1: RUN_ACTION } });
    const r = await dispatch({ url: `/${app.id}/actions/act1/run`, orgIds: [ORG], body: {} });
    assert.deepStrictEqual([r.statusCode, r.body.error], [404, 'App not found']);
    assert.strictEqual(runnerCalls.length, 0);
});

test('published app is runnable by an org viewer, but not from outside the org', async () => {
    const app = makeApp({ actionsPub: { act1: RUN_ACTION } });
    const ok = await dispatch({ url: `/${app.id}/actions/act1/run`, orgIds: [ORG], body: {} });
    assert.strictEqual(ok.statusCode, 200);
    const foreign = await dispatch({ url: `/${app.id}/actions/act1/run`, user: 'viewer-2', orgIds: ['other-org'], body: {} });
    assert.strictEqual(foreign.statusCode, 404);
});

test('group-scoped publish honours shared_groups', async () => {
    const app = makeApp({ actionsPub: { act1: RUN_ACTION }, sharedGroups: ['g1'] });
    const inGroup = await dispatch({ url: `/${app.id}/actions/act1/run`, user: 'viewer-3', orgIds: [ORG], groups: ['g1'], body: {} });
    assert.strictEqual(inGroup.statusCode, 200);
    const outGroup = await dispatch({ url: `/${app.id}/actions/act1/run`, user: 'viewer-4', orgIds: [ORG], groups: ['g2'], body: {} });
    assert.strictEqual(outGroup.statusCode, 404);
});

test('a Solution member may run an app no org or group publish reaches (APPS-15)', async () => {
    // Published to g1 inside org-1; this viewer is in neither. Only the
    // Solution the app is filed into can carry them — and it carries them to
    // the run bridge, not merely to a tile.
    const app = makeApp({ actionsPub: { act1: RUN_ACTION }, sharedGroups: ['g1'] });
    app.projectId = 'p1';
    const before = await dispatch({ url: `/${app.id}/actions/act1/run`, user: 'proj-1', orgIds: ['other-org'], body: {} });
    assert.strictEqual(before.statusCode, 404);

    projectRoles['proj-1:p1'] = 'viewer';
    try {
        const after = await dispatch({ url: `/${app.id}/actions/act1/run`, user: 'proj-1', orgIds: ['other-org'], body: {} });
        assert.strictEqual(after.statusCode, 200, 'the gate the directory promises is the gate the bridge applies');

        // Unpublished again: there is no frozen copy to run, and membership
        // does not conjure one.
        app.isPublished = false;
        const gone = await dispatch({ url: `/${app.id}/actions/act1/run`, user: 'proj-1', orgIds: ['other-org'], body: {} });
        assert.strictEqual(gone.statusCode, 404);
    } finally {
        delete projectRoles['proj-1:p1'];
        app.isPublished = true;
    }
});

test('unauthenticated request answers 401', async () => {
    const app = makeApp({ actionsPub: { act1: RUN_ACTION } });
    const r = await dispatch({ url: `/${app.id}/actions/act1/run`, user: null, body: {} });
    assert.strictEqual(r.statusCode, 401);
});

// ── Draft vs published definition ───────────────────────────────────────────

test('non-owner ALWAYS runs the published definition, even with ?draft=1', async () => {
    // Published copy wires act1 → auto-owner; the working draft rewired it to
    // auto-draft-only. Viewers must get the frozen published wiring.
    const app = makeApp({
        actionsPub: { act1: { kind: 'run_automation', automationId: 'auto-owner' } },
        actionsDraft: { act1: { kind: 'run_automation', automationId: 'auto-draft-only' } },
    });
    const r = await dispatch({ url: `/${app.id}/actions/act1/run?draft=1`, orgIds: [ORG], body: {}, query: { draft: '1' } });
    assert.strictEqual(r.statusCode, 200);
    assert.strictEqual(runnerCalls.length, 1);
    assert.deepStrictEqual([runnerCalls[0].automation.id, runnerCalls[0].opts.startedByUserId], ['auto-owner', 'viewer-1'], 'the signed-in person is the starter, from the session');
});

test('owner + ?draft=1 runs the working draft; owner without it runs the published copy', async () => {
    const app = makeApp({
        actionsPub: { act1: { kind: 'run_automation', automationId: 'auto-owner' } },
        actionsDraft: { act1: { kind: 'run_automation', automationId: 'auto-draft-only' } },
    });
    const draft = await dispatch({ url: `/${app.id}/actions/act1/run?draft=1`, user: OWNER, body: {}, query: { draft: '1' } });
    assert.strictEqual(draft.statusCode, 200);
    assert.strictEqual(runnerCalls[0].automation.id, 'auto-draft-only');

    const pub = await dispatch({ url: `/${app.id}/actions/act1/run`, user: OWNER, body: {} });
    assert.strictEqual(pub.statusCode, 200);
    assert.strictEqual(runnerCalls[1].automation.id, 'auto-owner');
});

test('draft-only action on a published app is invisible to viewers (404)', async () => {
    const app = makeApp({
        actionsPub: {},
        actionsDraft: { act1: RUN_ACTION },
    });
    const r = await dispatch({ url: `/${app.id}/actions/act1/run`, orgIds: [ORG], body: {} });
    assert.strictEqual(r.statusCode, 404);
});

// ── Automation ownership ────────────────────────────────────────────────────

test('automation owned by someone else answers 403 (post-wiring transfer)', async () => {
    const app = makeApp({ actionsPub: { act1: { kind: 'run_automation', automationId: 'auto-other' } } });
    const r = await dispatch({ url: `/${app.id}/actions/act1/run`, orgIds: [ORG], body: {} });
    assert.strictEqual(r.statusCode, 403);
    assert.strictEqual(runnerCalls.length, 0);
});

test('deleted automation answers 404', async () => {
    const app = makeApp({ actionsPub: { act1: { kind: 'run_automation', automationId: 'auto-gone' } } });
    const r = await dispatch({ url: `/${app.id}/actions/act1/run`, orgIds: [ORG], body: {} });
    assert.strictEqual(r.statusCode, 404);
});

test('an automationId in the body is refused — wiring comes from the definition only', async () => {
    const app = makeApp({ actionsPub: { act1: { kind: 'run_automation', automationId: 'auto-owner' } } });
    // The run body is closed (routes/studio/appRuntimeSchemas.js): the key is
    // refused by name before anything runs.
    await assert.rejects(dispatch({
        url: `/${app.id}/actions/act1/run`,
        orgIds: [ORG],
        body: { automationId: 'auto-other', formValues: {} },
    }), (err) => err.status === 400 && /"automationId"/.test(err.message));
    assert.strictEqual(runnerCalls.length, 0);

    const r = await dispatch({ url: `/${app.id}/actions/act1/run`, orgIds: [ORG], body: { formValues: {} } });
    assert.strictEqual(r.statusCode, 200);
    assert.strictEqual(runnerCalls.length, 1);
    assert.strictEqual(runnerCalls[0].automation.id, 'auto-owner');
});

// ── Role gate ───────────────────────────────────────────────────────────────
// Buttons carry `visibleToRoles`; the renderer merely HIDES a gated one, so the
// route proves the action is reachable for the viewer's role (stubbed gateway:
// owner → 'owner', any other viewer → 'member').

function screensWith(nodes, screenGate) {
    return [{
        id: 's1', name: 'Home',
        ...(screenGate ? { visibleToRoles: screenGate } : {}),
        sections: [{ id: 'sec1', children: nodes }],
    }];
}

const btn = (extra) => ({ id: 'cmp_btn', type: 'button', props: {}, onClick: 'act1', ...extra });

test('a viewer outside the button\'s visibleToRoles cannot run its action (403)', async () => {
    const app = makeApp({
        actionsPub: { act1: RUN_ACTION },
        screensPub: screensWith([btn({ visibleToRoles: ['admin'] })]),
    });
    const r = await dispatch({ url: `/${app.id}/actions/act1/run`, orgIds: [ORG], body: {} });
    assert.strictEqual(r.statusCode, 403);
    assert.strictEqual(runnerCalls.length, 0);
});

test('a viewer INSIDE the gate runs it; an ungated button is open to everyone', async () => {
    const gated = makeApp({
        actionsPub: { act1: RUN_ACTION },
        screensPub: screensWith([btn({ visibleToRoles: ['member'] })]),
    });
    const inRole = await dispatch({ url: `/${gated.id}/actions/act1/run`, orgIds: [ORG], body: {} });
    assert.strictEqual(inRole.statusCode, 200);

    const open = makeApp({ actionsPub: { act1: RUN_ACTION }, screensPub: screensWith([btn({ visibleToRoles: [] })]) });
    const r = await dispatch({ url: `/${open.id}/actions/act1/run`, orgIds: [ORG], body: {} });
    assert.strictEqual(r.statusCode, 200);
});

test('a rowActions wiring counts as UI wiring for the role gate', async () => {
    // Before the walker learned props.rowActions, a grid-only action (a delete
    // button on an admin-only grid) was classified "programmatic" and waved
    // through for every role — leaving RLS as the only fence.
    const grid = (gate) => ({
        id: 'cmp_grid', type: 'data_grid',
        props: { rowActions: [{ label: 'Del', actionId: 'act1' }] },
        ...(gate ? { visibleToRoles: gate } : {}),
    });
    const gated = makeApp({
        actionsPub: { act1: RUN_ACTION },
        screensPub: screensWith([grid(['admin'])]),
    });
    const denied = await dispatch({ url: `/${gated.id}/actions/act1/run`, orgIds: [ORG], body: {} });
    assert.strictEqual(denied.statusCode, 403);

    const open = makeApp({
        actionsPub: { act1: RUN_ACTION },
        screensPub: screensWith([grid(null)]),
    });
    const ok = await dispatch({ url: `/${open.id}/actions/act1/run`, orgIds: [ORG], body: {} });
    assert.strictEqual(ok.statusCode, 200);
});

test('the app OWNER is never role-gated', async () => {
    const app = makeApp({
        actionsPub: { act1: RUN_ACTION },
        screensPub: screensWith([btn({ visibleToRoles: ['admin'] })]),
    });
    const r = await dispatch({ url: `/${app.id}/actions/act1/run`, user: OWNER, body: {} });
    assert.strictEqual(r.statusCode, 200);
    assert.strictEqual(runnerCalls.length, 1);
});

test('a gate on the SCREEN or on an ancestor container hides the button too (403)', async () => {
    const byScreen = makeApp({ actionsPub: { act1: RUN_ACTION }, screensPub: screensWith([btn()], ['admin']) });
    const s = await dispatch({ url: `/${byScreen.id}/actions/act1/run`, orgIds: [ORG], body: {} });
    assert.strictEqual(s.statusCode, 403);

    const byContainer = makeApp({
        actionsPub: { act1: RUN_ACTION },
        screensPub: screensWith([{ id: 'cmp_box', type: 'container', props: {}, visibleToRoles: ['admin'], children: [btn()] }]),
    });
    const c = await dispatch({ url: `/${byContainer.id}/actions/act1/run`, orgIds: [ORG], body: {} });
    assert.strictEqual(c.statusCode, 403);
    assert.strictEqual(runnerCalls.length, 0);
});

test('ONE reachable wiring is enough, even when another is gated away', async () => {
    const app = makeApp({
        actionsPub: { act1: RUN_ACTION },
        screensPub: screensWith([
            btn({ id: 'cmp_admin', visibleToRoles: ['admin'] }),
            { id: 'cmp_grid', type: 'data_grid', props: {}, onRowClick: 'act1' },
        ]),
    });
    const r = await dispatch({ url: `/${app.id}/actions/act1/run`, orgIds: [ORG], body: {} });
    assert.strictEqual(r.statusCode, 200);
});

test('an action NO node wires runs for the owner only', async () => {
    const app = makeApp({ actionsPub: { act1: RUN_ACTION }, screensPub: screensWith([{ id: 'cmp_other', type: 'button', props: {}, onClick: 'act2', visibleToRoles: ['admin'] }]) });
    const member = await dispatch({ url: `/${app.id}/actions/act1/run`, user: 'viewer-9', orgIds: [ORG], body: {} });
    assert.deepStrictEqual([member.statusCode, runnerCalls.length], [403, 0]);
    const own = await dispatch({ url: `/${app.id}/actions/act1/run`, user: OWNER, body: {} });
    assert.deepStrictEqual([own.statusCode, runnerCalls.length], [200, 1]);
});

// ── Input mapping ───────────────────────────────────────────────────────────

test('static + field mapping resolves server-side; unmapped keys dropped silently', async () => {
    const app = makeApp({
        actionsPub: {
            act1: {
                kind: 'run_automation',
                automationId: 'auto-owner',
                inputMapping: {
                    fixed: { kind: 'static', value: 42 },
                    email: { kind: 'field', name: 'email' },
                    missing: { kind: 'field', name: 'notSent' },
                },
            },
        },
    });
    const r = await dispatch({
        url: `/${app.id}/actions/act1/run`,
        orgIds: [ORG],
        body: { formValues: { email: 'a@b.nl', sneaky: 'dropped', nested: { x: 1 } } },
    });
    assert.strictEqual(r.statusCode, 200);
    const payload = runnerCalls[0].opts.triggerPayload;
    assert.deepStrictEqual(payload.inputs, { fixed: 42, email: 'a@b.nl' });
    assert.strictEqual(payload._viewerUserId, 'viewer-1');
    assert.strictEqual(payload._studioAppId, app.id);
    assert.strictEqual(payload._actionId, 'act1');
    assert.strictEqual(runnerCalls[0].opts.triggerKind, 'studio_app');
    assert.strictEqual(runnerCalls[0].opts.mode, 'live');
});

test('omitted mapping passes ALL primitive formValues; objects/arrays dropped silently', async () => {
    const app = makeApp({ actionsPub: { act1: { kind: 'run_automation', automationId: 'auto-owner' } } });
    const r = await dispatch({
        url: `/${app.id}/actions/act1/run`,
        orgIds: [ORG],
        body: { formValues: { name: 'Tom', count: 3, ok: true, obj: { a: 1 }, arr: [1], nil: null } },
    });
    assert.strictEqual(r.statusCode, 200);
    assert.deepStrictEqual(runnerCalls[0].opts.triggerPayload.inputs, { name: 'Tom', count: 3, ok: true });
});

test('object value for a mapped field answers 400', async () => {
    const app = makeApp({
        actionsPub: {
            act1: {
                kind: 'run_automation',
                automationId: 'auto-owner',
                inputMapping: { email: { kind: 'field', name: 'email' } },
            },
        },
    });
    for (const bad of [{ nested: true }, ['a', 'b']]) {
        await assert.rejects(dispatch({
            url: `/${app.id}/actions/act1/run`,
            user: `viewer-badval-${Array.isArray(bad)}`,
            orgIds: [ORG],
            body: { formValues: { email: bad } },
        }), (e) => e.status === 400 && /email/.test(e.message));
    }
    assert.strictEqual(runnerCalls.length, 0);
});

// ── app_trigger targets: the typed bridge ───────────────────────────────────

function makeAppTriggerAutomation(id, params, owner = OWNER) {
    const a = {
        id, userId: owner, isActive: true, title: `Automation ${id}`,
        definition: { trigger: { id: 'trg', kind: 'app_trigger', params }, steps: [], edges: [] },
    };
    automations.set(id, a);
    return a;
}

test('app_trigger target: validated inputs land FLAT (no `inputs` nesting) with the audit keys', async () => {
    makeAppTriggerAutomation('auto-at1', [
        { name: 'title', type: 'string', required: true },
        { name: 'amount', type: 'number' },
        { name: 'meta', type: 'object' },
    ]);
    const app = makeApp({
        actionsPub: {
            act1: {
                kind: 'run_automation',
                automationId: 'auto-at1',
                inputMapping: { meta: { kind: 'static', value: '{"src":"app"}' } },
            },
        },
    });
    const r = await dispatch({
        url: `/${app.id}/actions/act1/run`,
        orgIds: [ORG],
        body: { formValues: { title: 'Report', amount: '42', sneaky: 'never' } },
    });
    assert.strictEqual(r.statusCode, 200, JSON.stringify(r.body));
    const payload = runnerCalls[0].opts.triggerPayload;
    assert.ok(!('inputs' in payload), 'flat payload — no inputs nesting');
    assert.strictEqual(payload.title, 'Report', 'identity mapping by declared name');
    assert.strictEqual(payload.amount, 42, 'numeric string coerced');
    assert.deepStrictEqual(payload.meta, { src: 'app' }, 'static JSON parsed for object param');
    assert.ok(!('sneaky' in payload), 'undeclared fields never forwarded');
    assert.strictEqual(payload._viewerUserId, 'viewer-1');
    assert.strictEqual(payload._studioAppId, app.id);
    assert.strictEqual(payload._actionId, 'act1');
    assert.strictEqual(runnerCalls[0].opts.triggerKind, 'studio_app', 'runtime label unchanged');
});

test('app_trigger target: missing required inputs answer 400 listing all names', async () => {
    makeAppTriggerAutomation('auto-at2', [
        { name: 'a', type: 'string', required: true },
        { name: 'doc', type: 'file', required: true },
    ]);
    const app = makeApp({ actionsPub: { act1: { kind: 'run_automation', automationId: 'auto-at2' } } });
    await assert.rejects(
        dispatch({ url: `/${app.id}/actions/act1/run`, orgIds: [ORG], body: { formValues: {} } }),
        (e) => e.status === 400 && /Missing required inputs: a, doc/.test(e.message),
    );
    assert.strictEqual(runnerCalls.length, 0);
});

test('app_trigger target: a type violation answers 400 naming the param', async () => {
    makeAppTriggerAutomation('auto-at3', [{ name: 'rows', type: 'array', required: true }]);
    const app = makeApp({ actionsPub: { act1: { kind: 'run_automation', automationId: 'auto-at3' } } });
    await assert.rejects(
        dispatch({ url: `/${app.id}/actions/act1/run`, orgIds: [ORG], body: { formValues: { rows: 'not json' } } }),
        (e) => e.status === 400 && /Input "rows" expects valid JSON/.test(e.message),
    );
    assert.strictEqual(runnerCalls.length, 0);
});

test('non-app_trigger target with a definition still gets the legacy nested payload', async () => {
    automations.set('auto-manual-def', {
        id: 'auto-manual-def', userId: OWNER, isActive: true,
        definition: { trigger: { id: 'trg', kind: 'manual' }, steps: [], edges: [] },
    });
    const app = makeApp({ actionsPub: { act1: { kind: 'run_automation', automationId: 'auto-manual-def' } } });
    const r = await dispatch({ url: `/${app.id}/actions/act1/run`, orgIds: [ORG], body: { formValues: { name: 'Tom', obj: { a: 1 } } } });
    assert.strictEqual(r.statusCode, 200);
    assert.deepStrictEqual(runnerCalls[0].opts.triggerPayload, {
        inputs: { name: 'Tom' },
        _viewerUserId: 'viewer-1',
        _studioAppId: app.id,
        _actionId: 'act1',
    }, 'byte-identical legacy payload');
});

// ── Run semantics ───────────────────────────────────────────────────────────

test('completed run answers 200 with final output only (no step internals)', async () => {
    runnerImpl = async () => ({ id: 'run-9', status: 'success', output: { total: 7 }, error: null, steps: ['SECRET'] });
    const app = makeApp({ actionsPub: { act1: RUN_ACTION } });
    const r = await dispatch({ url: `/${app.id}/actions/act1/run`, orgIds: [ORG], body: {} });
    assert.strictEqual(r.statusCode, 200);
    assert.deepStrictEqual(r.body, { runId: 'run-9', status: 'success', output: { total: 7 }, error: null });
    assert.ok(!('steps' in r.body));
});

test('output falls back to the last top-level step when the run row has no output', async () => {
    // The real run ROW has no output column (executeAutomation returns the
    // persisted row), so the bridge derives it from the terminal top-level
    // step. Child rows (parentStepId set) and the trigger are skipped.
    runnerImpl = async () => ({ id: 'run-d', status: 'success', error: null });
    stepsByRun.set('run-d', [
        { stepId: 'trig', stepType: 'trigger', parentStepId: null, output: { ignore: true } },
        { stepId: 's1', stepType: 'integration_action', parentStepId: null, output: { rows: [1, 2] } },
        { stepId: 's1.child', stepType: 'integration_action', parentStepId: 's1', output: { child: true } },
        { stepId: 's2', stepType: 'integration_action', parentStepId: null, output: { rows: [{ name: 'A' }], count: 1 } },
    ]);
    const app = makeApp({ actionsPub: { act1: RUN_ACTION } });
    const r = await dispatch({ url: `/${app.id}/actions/act1/run`, orgIds: [ORG], body: {} });
    assert.strictEqual(r.statusCode, 200);
    assert.deepStrictEqual(r.body.output, { rows: [{ name: 'A' }], count: 1 });
    assert.strictEqual(r.body.status, 'success');
});

test('an answer too large to keep says so (_outputTooLarge) instead of passing as "no output"', async () => {
    // Over the 256 KB row cap AND over the full-copy limit: the row holds only
    // the truncation sentinel, with no kept copy to swap in. deriveRunOutcome
    // reports that as outputTooLarge; the app must hear it, or a list bound
    // to the answer is just empty with nothing saying why.
    const { truncatePayload } = require('../stores/automationStore/payloadTruncation');
    const big = truncatePayload({ value: Array.from({ length: 300 }, (_, i) => ({ id: `m${i}`, body: 'x'.repeat(900) })) });
    assert.strictEqual(big.truncated, true, 'the fixture is over the cap');
    runnerImpl = async () => ({ id: 'run-big', status: 'success', error: null });
    stepsByRun.set('run-big', [{ runId: 'run-big', stepId: 's1', stepType: 'integration_action', parentStepId: null, attempts: 1, output: big.value }]);
    const app = makeApp({ actionsPub: { act1: RUN_ACTION } });
    const r = await dispatch({ url: `/${app.id}/actions/act1/run`, orgIds: [ORG], body: {} });
    assert.strictEqual(r.statusCode, 200);
    assert.strictEqual(r.body.output, null, 'never the sentinel as if it were data');
    assert.strictEqual(r.body._outputTooLarge, true);

    // A run whose answer fit carries no such field: the body stays byte-identical.
    runnerImpl = async () => ({ id: 'run-small', status: 'success', error: null });
    stepsByRun.set('run-small', [{ runId: 'run-small', stepId: 's1', stepType: 'integration_action', parentStepId: null, output: { ok: 1 } }]);
    const small = await dispatch({ url: `/${app.id}/actions/act1/run`, orgIds: [ORG], body: {} });
    assert.ok(!('_outputTooLarge' in small.body));
});

test('output is null for a failed run (no step derivation)', async () => {
    runnerImpl = async () => ({ id: 'run-f', status: 'error', error: 'boom' });
    stepsByRun.set('run-f', [{ stepId: 's1', stepType: 'integration_action', parentStepId: null, output: { partial: true } }]);
    const app = makeApp({ actionsPub: { act1: RUN_ACTION } });
    const r = await dispatch({ url: `/${app.id}/actions/act1/run`, orgIds: [ORG], body: {} });
    assert.strictEqual(r.statusCode, 200);
    assert.strictEqual(r.body.output, null);
    assert.strictEqual(r.body.error, 'boom');
});

test('a run that beats the sync-wait cap leaves no guard timer armed', async () => {
    // The cap is a timer raced against the run. Left armed after the answer,
    // it held the request's closure for the rest of the wait (a minute in
    // production) after every run that finished in time.
    const armedTimers = () => process.getActiveResourcesInfo().filter((r) => r === 'Timeout').length;
    runnerImpl = async () => ({ id: 'run-t', status: 'success', output: null, error: null });
    const app = makeApp({ actionsPub: { act1: RUN_ACTION } });
    const before = armedTimers();
    const r = await dispatch({ url: `/${app.id}/actions/act1/run`, orgIds: [ORG], body: {} });
    assert.strictEqual(r.statusCode, 200);
    assert.strictEqual(armedTimers(), before, 'the guard timer is cleared once the run wins the race');
});

test('a refused or missing run never answers with an unpollable 202', async () => {
    const app = makeApp({ actionsPub: { act1: RUN_ACTION } });
    const request = { url: `/${app.id}/actions/act1/run`, orgIds: [ORG], body: { wait: false } };
    runnerImpl = async () => { throw new Error('start unavailable'); };
    await assert.rejects(dispatch(request), /start unavailable/);
    runnerImpl = async () => null;
    await assert.rejects(dispatch(request), /did not start/);
});

test('sync-wait timeout answers 202 with the real run id, and only its starter can poll it', async () => {
    const app = makeApp({ actionsPub: { act1: RUN_ACTION } });
    const run = actionRun(app, 'run-live');
    runsById.set(run.id, run);
    runnerImpl = (_, opts) => new Promise(() => opts.onRunCreated(run));
    const r = await dispatch({ url: `/${app.id}/actions/act1/run`, orgIds: [ORG], body: {} });
    assert.strictEqual(r.statusCode, 202);
    assert.deepStrictEqual(r.body, { runId: 'run-live', status: 'pending' });

    const poll = { method: 'GET', url: `/${app.id}/actions/runs/run-live`, orgIds: [ORG] };
    assert.strictEqual((await dispatch(poll)).body.status, 'running');
    assert.strictEqual((await dispatch({ ...poll, user: 'viewer-2' })).statusCode, 403);
    app.publishedDefinition = defWithActions({});
    assert.strictEqual((await dispatch(poll)).statusCode, 403, 'the role grant must still exist');
});

test('two clicks by the same viewer get the right ids even when creation finishes in reverse order', async () => {
    const app = makeApp({ actionsPub: { act1: RUN_ACTION } });
    const starts = new Map();
    runnerImpl = (_, { onRunCreated, triggerPayload }) => new Promise(() => {
        starts.set(triggerPayload.inputs.key, onRunCreated);
        if (starts.size === 2) setImmediate(() => {
            for (const key of ['b', 'a']) starts.get(key)(actionRun(app, `run-${key}`));
        });
    });
    const replies = await Promise.all(['a', 'b'].map(key => dispatch({
        url: `/${app.id}/actions/act1/run`, orgIds: [ORG],
        body: { wait: false, formValues: { key } },
    })));
    assert.deepStrictEqual(replies.map(r => [r.statusCode, r.body.runId]), [[202, 'run-a'], [202, 'run-b']]);
});

test('markRunning concurrency skip is surfaced as status:"skipped"', async () => {
    runnerImpl = async () => ({
        id: 'run-skip',
        status: 'cancelled',
        error: 'Skipped: automation already running',
        summary: 'Skipped — this automation was already running.',
        output: null,
    });
    const app = makeApp({ actionsPub: { act1: RUN_ACTION } });
    const r = await dispatch({ url: `/${app.id}/actions/act1/run`, orgIds: [ORG], body: {} });
    assert.strictEqual(r.statusCode, 200);
    assert.strictEqual(r.body.status, 'skipped');
    assert.match(r.body.message, /already running/i);
});

test('usage is logged under the OWNER with source studio_app_action', async () => {
    const app = makeApp({ actionsPub: { act1: RUN_ACTION } });
    const r = await dispatch({ url: `/${app.id}/actions/act1/run`, orgIds: [ORG], body: {} });
    assert.strictEqual(r.statusCode, 200);
    // logUsage fires on run settle (fire-and-forget) — allow the microtask.
    await new Promise(resolve => setImmediate(resolve));
    assert.strictEqual(usageEntries.length, 1);
    const entry = usageEntries[0];
    assert.strictEqual(entry.user_id, OWNER, 'usage attributed to the app owner, not the viewer');
    assert.strictEqual(entry.organization_id, ORG);
    assert.strictEqual(entry.source, 'studio_app_action');
    assert.strictEqual(entry.agent_id, app.id);
    assert.strictEqual(entry.agent_type, 'studio_app');
    // The viewer who clicked is the actor; the automation run is the run.
    assert.strictEqual(entry.actor_user_id, 'viewer-1');
    assert.strictEqual(entry.run_id, 'run-default');
});

// ── Body cap ────────────────────────────────────────────────────────────────

// The body limit itself (default, raised, 0, the named refusal): studioAppsRun.bodyLimit.test.js.

// ── Run polling ─────────────────────────────────────────────────────────────

test('poll: run belonging to the app owner is returned without steps', async () => {
    const app = makeApp({ actionsPub: { act1: RUN_ACTION } });
    runsById.set('run-1', actionRun(app, 'run-1', { status: 'success', output: { n: 1 }, error: null, steps: ['SECRET'] }));
    const r = await dispatch({ method: 'GET', url: `/${app.id}/actions/runs/run-1`, orgIds: [ORG] });
    assert.strictEqual(r.statusCode, 200);
    assert.deepStrictEqual(r.body, { runId: 'run-1', status: 'success', output: { n: 1 }, error: null });
});

test('direct replies and polls agree on the result, app effects and unreadable steps', async t => {
    const app = makeApp({ actionsPub: { act1: RUN_ACTION } });
    const run = actionRun(app, 'same-answer', { status: 'success', error: null });
    runsById.set(run.id, run);
    runnerImpl = async () => run;
    const direct = () => dispatch({ url: `/${app.id}/actions/act1/run`, orgIds: [ORG], body: {} });
    const poll = () => dispatch({ method: 'GET', url: `/${app.id}/actions/runs/${run.id}`, orgIds: [ORG] });
    const output = { count: 7 };
    const effects = { toast: { message: 'Saved', tone: 'success' } };
    stepsByRun.set(run.id, [
        { stepId: 'data', stepType: 'datatable', output },
        { stepId: 'reply', stepType: 'return_to_app', output: { _appEffects: effects } },
    ]);
    const result = { runId: run.id, status: 'success', error: null };
    for (const call of [direct, poll]) {
        assert.deepStrictEqual((await call()).body, { ...result, output, _appEffects: effects });
    }
    t.mock.method(stepsByRun, 'get', () => { throw new Error('Cannot read the steps'); });
    for (const call of [direct, poll]) {
        assert.deepStrictEqual((await call()).body, { ...result, output: null, _appEffectsUnknown: true });
    }
});

test('poll: a foreign run (not the app owner\'s) answers 403', async () => {
    const app = makeApp({ actionsPub: { act1: RUN_ACTION } });
    runsById.set('run-2', actionRun(app, 'run-2', { userId: 'someone-else' }));
    const r = await dispatch({ method: 'GET', url: `/${app.id}/actions/runs/run-2`, orgIds: [ORG] });
    assert.strictEqual(r.statusCode, 403);
});

test('poll: after a wait the same click follows the new leg, exposing only its final answer', async () => {
    const app = makeApp({ actionsPub: { act1: RUN_ACTION } });
    const root = actionRun(app, 'click', { status: 'awaiting_time' });
    runsById.set(root.id, root);
    const poll = () => dispatch({ method: 'GET', url: `/${app.id}/actions/runs/click`, orgIds: [ORG] });
    assert.strictEqual((await poll()).body.status, 'awaiting_time');
    root.status = 'success';
    root.output = 'old answer';
    const next = actionRun(app, 'next', { parentRunId: root.id, rootRunId: root.id, status: 'awaiting_callback' });
    runsById.set(next.id, next);
    assert.deepStrictEqual((await poll()).body, { runId: root.id, status: 'awaiting_callback', output: null, error: null });
    next.status = 'success';
    const end = actionRun(app, 'answer', { parentRunId: next.id, rootRunId: root.id, status: 'error', error: 'Delivery failed' });
    runsById.set(end.id, end);
    assert.deepStrictEqual((await poll()).body, { runId: root.id, status: 'error', output: null, error: 'Delivery failed' });
    end.status = 'success';
    end.error = null;
    stepsByRun.set(end.id, [{ runId: end.id, stepId: 'result', stepType: 'integration_action', parentStepId: null, output: { n: 9 } }]);
    assert.deepStrictEqual((await poll()).body, { runId: root.id, status: 'success', output: { n: 9 }, error: null });
    for (const change of [{ _actionId: 'other' }, { _studioDraft: true }, { _studioAppId: 'another' }, { _viewerUserId: 'another' }]) {
        next.triggerPayload = { ...root.triggerPayload, ...change };
        assert.strictEqual((await poll()).statusCode, 403);
    }
});

test('poll and run both refuse a transferred automation even when the owner retained their id', async () => {
    const action = { ...RUN_ACTION, automationId: 'org-changed' };
    const app = makeApp({ actionsPub: { act1: action } });
    const automation = makeAutomation(action.automationId);
    automation.organizationId = 'other-org';
    runsById.set('moved', actionRun(app, 'moved', { automationId: automation.id, status: 'success', output: 'old answer' }));
    assert.strictEqual((await dispatch({ method: 'GET', url: `/${app.id}/actions/runs/moved`, orgIds: [ORG] })).statusCode, 403);
    assert.strictEqual((await dispatch({ url: `/${app.id}/actions/act1/run`, orgIds: [ORG], body: {} })).statusCode, 403);
});

test('poll: an owner run started by a DIFFERENT app answers 403', async () => {
    const app = makeApp({ actionsPub: { act1: RUN_ACTION } });
    runsById.set('run-x', actionRun({ id: 'some-other-app' }, 'run-x'));
    const r = await dispatch({ method: 'GET', url: `/${app.id}/actions/runs/run-x`, orgIds: [ORG] });
    assert.strictEqual(r.statusCode, 403);
    runsById.set('run-c', actionRun(app, 'run-c', { status: 'success', output: { n: 5 }, error: null, connectionsMode: 'caller' }));
    assert.strictEqual((await dispatch({ method: 'GET', url: `/${app.id}/actions/runs/run-c`, orgIds: [ORG], user: 'viewer-2' })).statusCode, 403, 'a caller-mode run: not for another viewer');
    assert.strictEqual((await dispatch({ method: 'GET', url: `/${app.id}/actions/runs/run-c`, orgIds: [ORG], user: 'viewer-1' })).body.output.n, 5);
});

test('poll: payload fields cannot turn a manual run or someone else’s click into this viewer’s result', async () => {
    const app = makeApp({ actionsPub: { act1: RUN_ACTION } });
    for (const override of [{ triggerKind: 'manual' }, { startedByUserId: 'viewer-2' }, { startedByUserId: null }, { automationId: 'auto-other' }]) {
        runsById.set('run-m', actionRun(app, 'run-m', override));
        assert.strictEqual((await dispatch({ method: 'GET', url: `/${app.id}/actions/runs/run-m`, orgIds: [ORG] })).statusCode, 403);
    }
});

test('poll: missing run answers 404; non-visible app answers 404 before the run is looked at', async () => {
    const app = makeApp({ actionsPub: { act1: RUN_ACTION } });
    const missing = await dispatch({ method: 'GET', url: `/${app.id}/actions/runs/run-nope`, orgIds: [ORG] });
    assert.strictEqual(missing.statusCode, 404);

    const hidden = makeApp({ published: false, actionsPub: { act1: RUN_ACTION } });
    runsById.set('run-3', { id: 'run-3', userId: OWNER, status: 'success', output: null, error: null });
    const r = await dispatch({ method: 'GET', url: `/${hidden.id}/actions/runs/run-3`, orgIds: [ORG] });
    assert.strictEqual(r.statusCode, 404);
    assert.strictEqual(r.body.error, 'App not found');
});

// ── Rate limiting ───────────────────────────────────────────────────────────

test('actionRunLimiter is registered on the run route, after auth and before body parsing', () => {
    const layer = router.stack.find(l => l.route?.path === '/:id/actions/:actionId/run' && l.route.methods.post);
    assert.ok(layer, 'POST /:id/actions/:actionId/run registered');
    const names = layer.route.stack.map(l => l.name);
    assert.strictEqual(names[0], 'requireAuth');
    assert.strictEqual(names[1], 'rateLimitMiddleware', `limiter right after auth (got ${names.join(',')})`);
    assert.strictEqual(names[2], 'jsonParser', 'limiter precedes body parsing');
});

test('11th run in a minute for the same user+app is throttled; other users/apps unaffected', async () => {
    const app = makeApp({ actionsPub: { act1: RUN_ACTION } });
    const other = makeApp({ actionsPub: { act1: RUN_ACTION } });
    let last = null;
    for (let i = 0; i < 11; i++) {
        last = await dispatch({ url: `/${app.id}/actions/act1/run`, user: 'flooder', orgIds: [ORG], body: {} });
    }
    assert.strictEqual(last.statusCode, 429, 'the 11th request in the window is throttled');
    assert.ok(parseInt(last.headers['retry-after'], 10) >= 1, 'Retry-After header set');
    // Same user, different app → its own bucket.
    const otherApp = await dispatch({ url: `/${other.id}/actions/act1/run`, user: 'flooder', orgIds: [ORG], body: {} });
    assert.strictEqual(otherApp.statusCode, 200);
    // Different user, same app → its own bucket.
    const otherUser = await dispatch({ url: `/${app.id}/actions/act1/run`, user: 'calm-viewer', orgIds: [ORG], body: {} });
    assert.strictEqual(otherUser.statusCode, 200);
});

// ── POST /:id/actions/:actionId/step ─────────────────────────────────────────
//
// A v2 action sequence. Pre-order flatten:
//   0 toast(client)  1 create_record(server)  2 condition(client)
//   3 update_record(server, nested in `then`)
const SEQ_ACTION = {
    kind: 'sequence',
    steps: [
        { kind: 'toast', message: 'hi' },
        { kind: 'create_record', tableId: 'tbl_x', values: { title: { kind: 'field', name: 'title' } } },
        {
            kind: 'condition', expr: 'true',
            then: [{ kind: 'update_record', tableId: 'tbl_x', recordId: { kind: 'static', value: 'r' }, values: {} }],
            else: [],
        },
    ],
};

test('step: a server-kind step (create_record) executes acts-as-owner and returns its result', async () => {
    const app = makeApp({ actionsPub: { seq: SEQ_ACTION } });
    const r = await dispatch({
        url: `/${app.id}/actions/seq/step`,
        orgIds: [ORG],
        body: { stepIndex: 1, formValues: { title: 'Hello' }, vars: {} },
    });
    assert.strictEqual(r.statusCode, 200);
    assert.deepStrictEqual(r.body, { ok: true, result: { id: 'rec_new' } });
    assert.strictEqual(stepCalls.length, 1);
    const call = stepCalls[0];
    assert.strictEqual(call.app.userId, OWNER, 'executor runs against the app owner');
    assert.strictEqual(call.step.kind, 'create_record', 'the step is resolved from the DEFINITION by index');
    assert.strictEqual(call.ctx.viewerId, 'viewer-1', 'the viewer identity rides in ctx');
    assert.strictEqual(call.ctx.role, 'member', 'role resolved via the RLS gateway');
    assert.strictEqual(call.ctx.orgId, ORG);
    assert.deepStrictEqual(call.ctx.formValues, { title: 'Hello' });
});

test('step: a nested server step (inside a condition branch) resolves by its pre-order index', async () => {
    const app = makeApp({ actionsPub: { seq: SEQ_ACTION } });
    const r = await dispatch({
        url: `/${app.id}/actions/seq/step`,
        orgIds: [ORG],
        body: { stepIndex: 3, formValues: {}, vars: {} },
    });
    assert.strictEqual(r.statusCode, 200);
    assert.strictEqual(stepCalls.length, 1);
    assert.strictEqual(stepCalls[0].step.kind, 'update_record');
});

test('step: a CLIENT-only step index is rejected (400), executor never called', async () => {
    const app = makeApp({ actionsPub: { seq: SEQ_ACTION } });
    for (const idx of [0, 2]) { // toast, condition
        const r = await dispatch({
            url: `/${app.id}/actions/seq/step`,
            user: `viewer-client-${idx}`,
            orgIds: [ORG],
            body: { stepIndex: idx },
        });
        assert.strictEqual(r.statusCode, 400, `client step index ${idx} → 400`);
        assert.match(r.body.error, /does not run on the server/i);
    }
    assert.strictEqual(stepCalls.length, 0);
});

test('step: an out-of-range step index answers 404; a missing or negative one is refused', async () => {
    const app = makeApp({ actionsPub: { seq: SEQ_ACTION } });
    const r = await dispatch({ url: `/${app.id}/actions/seq/step`, user: 'viewer-oob-9', orgIds: [ORG], body: { stepIndex: 9 } });
    assert.strictEqual(r.statusCode, 404);
    // Not a position at all: the step schema refuses it before the app is read.
    for (const body of [{ stepIndex: -1 }, {}]) {
        await assert.rejects(dispatch({ url: `/${app.id}/actions/seq/step`, user: `viewer-oob-${body.stepIndex}`, orgIds: [ORG], body }),
            (err) => err.status === 400 && /stepIndex/.test(err.message));
    }
    assert.strictEqual(stepCalls.length, 0);
});

test('step: a bare v1 run_automation action is an implicit 1-step sequence (index 0)', async () => {
    const app = makeApp({ actionsPub: { act1: RUN_ACTION } });
    const r = await dispatch({ url: `/${app.id}/actions/act1/step`, orgIds: [ORG], body: { stepIndex: 0 } });
    assert.strictEqual(r.statusCode, 200);
    assert.strictEqual(stepCalls.length, 1);
    assert.strictEqual(stepCalls[0].step.kind, 'run_automation');
});

/**
 * `create_record` became a top-level ACTION kind (P2), not just a sequence
 * step, so a button can be wired straight to "add a row". No new server path
 * was needed — a bare action normalizes to a 1-step sequence — but "no new
 * path was needed" is a claim, and this is the test that checks it: the step
 * has to actually reach the executor, with the tableId and the column values
 * the author wrote.
 */
test('step: a bare v1 create_record action reaches the executor with its values', async () => {
    const action = {
        kind: 'create_record',
        tableId: 'tbl_x',
        values: { title: { kind: 'field', name: 'title' } },
    };
    const app = makeApp({ actionsPub: { add: action } });
    const r = await dispatch({ url: `/${app.id}/actions/add/step`, orgIds: [ORG], body: { stepIndex: 0 } });
    assert.strictEqual(r.statusCode, 200);
    assert.strictEqual(stepCalls.length, 1);
    assert.strictEqual(stepCalls[0].step.kind, 'create_record');
    assert.strictEqual(stepCalls[0].step.tableId, 'tbl_x');
    // The column map is the half that used to disappear on save; it must also
    // survive the trip to the executor.
    assert.deepEqual(stepCalls[0].step.values, { title: { kind: 'field', name: 'title' } });
});

test('step: a bare v1 CLIENT action (navigate) at index 0 is rejected (400)', async () => {
    const app = makeApp({ actionsPub: { go: { kind: 'navigate', screenId: 's2' } } });
    const r = await dispatch({ url: `/${app.id}/actions/go/step`, orgIds: [ORG], body: { stepIndex: 0 } });
    assert.strictEqual(r.statusCode, 400);
    assert.strictEqual(stepCalls.length, 0);
});

test('step: unknown actionId answers 404', async () => {
    const app = makeApp({ actionsPub: { seq: SEQ_ACTION } });
    const r = await dispatch({ url: `/${app.id}/actions/missing/step`, orgIds: [ORG], body: { stepIndex: 1 } });
    assert.strictEqual(r.statusCode, 404);
    assert.strictEqual(stepCalls.length, 0);
});

test('step: an invisible app answers 404 before any step work (no existence leak)', async () => {
    const app = makeApp({ published: false, actionsPub: { seq: SEQ_ACTION }, actionsDraft: { seq: SEQ_ACTION } });
    const r = await dispatch({ url: `/${app.id}/actions/seq/step`, user: 'viewer-x', orgIds: [ORG], body: { stepIndex: 1 } });
    assert.strictEqual(r.statusCode, 404);
    assert.strictEqual(r.body.error, 'App not found');
    assert.strictEqual(stepCalls.length, 0);
});

test('step: non-owner ALWAYS runs the published definition, even with ?draft=1', async () => {
    // Published wires index 1 → create_record on tbl_x; the draft rewired the
    // sequence so index 1 is a delete_record. A viewer must get the published one.
    const app = makeApp({
        actionsPub: { seq: SEQ_ACTION },
        actionsDraft: { seq: { kind: 'sequence', steps: [
            { kind: 'toast', message: 'hi' },
            { kind: 'delete_record', tableId: 'tbl_x', recordId: { kind: 'static', value: 'r' } },
        ] } },
    });
    const r = await dispatch({ url: `/${app.id}/actions/seq/step?draft=1`, orgIds: [ORG], body: { stepIndex: 1 }, query: { draft: '1' } });
    assert.strictEqual(r.statusCode, 200);
    assert.strictEqual(stepCalls[0].step.kind, 'create_record', 'frozen published wiring, not the draft');
});

test('step: owner + ?draft=1 resolves the working draft', async () => {
    const app = makeApp({
        actionsPub: { seq: SEQ_ACTION },
        actionsDraft: { seq: { kind: 'sequence', steps: [
            { kind: 'toast', message: 'hi' },
            { kind: 'delete_record', tableId: 'tbl_x', recordId: { kind: 'static', value: 'r' } },
        ] } },
    });
    const r = await dispatch({ url: `/${app.id}/actions/seq/step?draft=1`, user: OWNER, body: { stepIndex: 1 }, query: { draft: '1' } });
    assert.strictEqual(r.statusCode, 200);
    assert.strictEqual(stepCalls[0].step.kind, 'delete_record');
    assert.strictEqual(stepCalls[0].ctx.role, 'owner');
});

test('step: a handled failure comes back as { ok:false }', async () => {
    stepResult = { ok: false, error: 'Record not found' };
    const app = makeApp({ actionsPub: { seq: SEQ_ACTION } });
    const r = await dispatch({ url: `/${app.id}/actions/seq/step`, orgIds: [ORG], body: { stepIndex: 1 } });
    assert.strictEqual(r.statusCode, 200);
    assert.strictEqual(r.body.ok, false);
    assert.strictEqual(r.body.error, 'Record not found');
});

test('step: an older client that sends every variable still runs when the body fits', async () => {
    const app = makeApp({ actionsPub: { seq: SEQ_ACTION } });
    const vars = Object.fromEntries(Array.from({ length: 40 }, (_, i) => [`v${i}`, 'x'.repeat(4 * 1024)]));
    const r = await dispatch({ url: `/${app.id}/actions/seq/step`, orgIds: [ORG], body: { stepIndex: 1, formValues: {}, vars } });
    assert.strictEqual(r.statusCode, 200);
    assert.strictEqual(r.body.ok, true);
});

// The usage row of a step and the attribution of its AI calls: studioAppsRun.usage.test.js.

test('step: the executor gets the FULL viewer row filters read (id + role + org)', async () => {
    const app = makeApp({ actionsPub: { seq: SEQ_ACTION } });
    const r = await dispatch({ url: `/${app.id}/actions/seq/step`, userOrgId: ORG, orgIds: [ORG], body: { stepIndex: 1 } });
    assert.strictEqual(r.statusCode, 200);
    assert.deepStrictEqual(stepCalls[0].ctx.viewer, { id: 'viewer-1', role: 'member', organizationId: ORG });
});

test('step: an automation step consumes the ACTION-RUN budget (no 6x bypass via /step)', async () => {
    // Index 0 of the bare v1 action IS the run_automation step.
    const app = makeApp({ actionsPub: { act1: RUN_ACTION, seq: SEQ_ACTION } });
    let last = null;
    for (let i = 0; i < 11; i++) {
        last = await dispatch({ url: `/${app.id}/actions/act1/step`, user: 'step-flooder', orgIds: [ORG], body: { stepIndex: 0 } });
    }
    assert.strictEqual(last.statusCode, 429, 'the 11th automation step in the window is throttled');
    assert.strictEqual(stepCalls.length, 10);
    // One shared bucket with /run — the budget is spent, not doubled.
    const viaRun = await dispatch({ url: `/${app.id}/actions/act1/run`, user: 'step-flooder', orgIds: [ORG], body: {} });
    assert.strictEqual(viaRun.statusCode, 429);
    // A cheap record step keeps its own looser bucket.
    const cheap = await dispatch({ url: `/${app.id}/actions/seq/step`, user: 'step-flooder', orgIds: [ORG], body: { stepIndex: 1 } });
    assert.strictEqual(cheap.statusCode, 200);
});

test('step: unauthenticated request answers 401', async () => {
    const app = makeApp({ actionsPub: { seq: SEQ_ACTION } });
    const r = await dispatch({ url: `/${app.id}/actions/seq/step`, user: null, body: { stepIndex: 1 } });
    assert.strictEqual(r.statusCode, 401);
});

// ── Role gate on /step ──────────────────────────────────────────────────────
// /run had one; /step had none. Every action in a v2 template is a sequence, so
// a whole app could hide a button from a role and then happily accept that
// role's POST of its actionId.

const rlsGatewayStub = require('../appStudio/rlsGateway');
const realResolveViewerRole = rlsGatewayStub.resolveViewerRole;

const HEAVY_SEQ = {
    kind: 'sequence',
    steps: [{ kind: 'ai_generate', prompt: 'draft a reply', resultVar: 'draft' }],
};

test('step: a viewer outside the button\'s visibleToRoles gets 403, executor never called', async () => {
    const app = makeApp({
        actionsPub: { seq: SEQ_ACTION },
        screensPub: screensWith([{ id: 'cmp_b', type: 'button', props: {}, onClick: 'seq', visibleToRoles: ['admin'] }]),
    });
    const r = await dispatch({ url: `/${app.id}/actions/seq/step`, orgIds: [ORG], body: { stepIndex: 1 } });
    assert.strictEqual(r.statusCode, 403);
    assert.strictEqual(stepCalls.length, 0);
});

test('step: the owner is never gated by their own visibleToRoles', async () => {
    const app = makeApp({
        actionsPub: { seq: SEQ_ACTION },
        screensPub: screensWith([{ id: 'cmp_b', type: 'button', props: {}, onClick: 'seq', visibleToRoles: ['admin'] }]),
    });
    const r = await dispatch({ url: `/${app.id}/actions/seq/step`, user: OWNER, orgIds: [ORG], body: { stepIndex: 1 } });
    assert.strictEqual(r.statusCode, 200);
});

test('step: a heavy step is refused for a viewer with no role at all', async (t) => {
    // ai_*/send_email/kb_query touch no table, so RLS never sees them — but they
    // spend the OWNER's model quota and mail allowance.
    rlsGatewayStub.resolveViewerRole = async (app, viewerId) => (app.userId === viewerId ? 'owner' : null);
    t.after(() => { rlsGatewayStub.resolveViewerRole = realResolveViewerRole; });

    const app = makeApp({ actionsPub: { heavy: HEAVY_SEQ, seq: SEQ_ACTION } });
    const r = await dispatch({ url: `/${app.id}/actions/heavy/step`, orgIds: [ORG], body: { stepIndex: 0 } });
    assert.strictEqual(r.statusCode, 403);
    assert.strictEqual(stepCalls.length, 0);

    // A cheap data step still goes through: RLS is the authority there, and it
    // will refuse a roleless viewer on its own terms rather than pre-emptively.
    const cheap = await dispatch({ url: `/${app.id}/actions/seq/step`, orgIds: [ORG], body: { stepIndex: 1 } });
    assert.strictEqual(cheap.statusCode, 200);
});

test('step: the 403 lands BEFORE the heavy-step budget is charged', async () => {
    // A refusal that has already spent someone's daily allowance is a bug of
    // its own: eleven denied clicks must not lock the app for the whole team.
    const app = makeApp({
        actionsPub: { heavy: HEAVY_SEQ },
        screensPub: screensWith([{ id: 'cmp_b', type: 'button', props: {}, onClick: 'heavy', visibleToRoles: ['admin'] }]),
    });
    for (let i = 0; i < 11; i++) {
        const r = await dispatch({ url: `/${app.id}/actions/heavy/step`, user: 'budget-probe', orgIds: [ORG], body: { stepIndex: 0 } });
        assert.strictEqual(r.statusCode, 403, `attempt ${i + 1} must be a role refusal, not a 429`);
    }
});

// ── call_action: a called action's server step through callPath ─────────────
//
// root: 0 toast, 1 call_action → callee. callee: 0 create_record (reads params.x).
const CALL_ROOT = { kind: 'sequence', steps: [{ kind: 'toast', message: 'hi' }, { kind: 'call_action', actionId: 'callee', params: { x: { kind: 'static', value: 1 } } }] };
const CALLEE = { kind: 'sequence', steps: [{ kind: 'create_record', tableId: 'tbl_x', values: { title: { kind: 'formula', expr: 'params.x' } } }] };

test('step: callPath runs the called action\'s create_record with params; the URL keeps the root', async () => {
    const app = makeApp({ actionsPub: { root: CALL_ROOT, callee: CALLEE } });
    const r = await dispatch({ url: `/${app.id}/actions/root/step`, orgIds: [ORG], body: { stepIndex: 0, callPath: [1], params: { x: 'from call' } } });
    assert.strictEqual(r.statusCode, 200);
    assert.deepStrictEqual(r.body, { ok: true, result: { id: 'rec_new' } }, 'no notes key without notes');
    assert.strictEqual(stepCalls.length, 1);
    assert.strictEqual(stepCalls[0].step.kind, 'create_record');
    assert.deepStrictEqual(stepCalls[0].ctx.params, { x: 'from call' });
    assert.strictEqual(stepCalls[0].ctx.actionId, 'callee', 'the audit stamp is the action that holds the step');
});

test('step: a callPath hop that is not a call_action answers 404 Step not found', async () => {
    const app = makeApp({ actionsPub: { root: CALL_ROOT, callee: CALLEE } });
    const r = await dispatch({ url: `/${app.id}/actions/root/step`, orgIds: [ORG], body: { stepIndex: 0, callPath: [0] } });
    assert.strictEqual(r.statusCode, 404);
    assert.strictEqual(r.body.error, 'Step not found');
    assert.strictEqual(stepCalls.length, 0);
});

test('step: the role gate is the ROOT\'s (403 even when the callee is wired to an open button)', async () => {
    const app = makeApp({
        actionsPub: { root: CALL_ROOT, callee: CALLEE },
        screensPub: screensWith([
            { id: 'cmp_gated', type: 'button', props: {}, onClick: 'root', visibleToRoles: ['admin'] },
            { id: 'cmp_open', type: 'button', props: {}, onClick: 'callee' },
        ]),
    });
    const r = await dispatch({ url: `/${app.id}/actions/root/step`, orgIds: [ORG], body: { stepIndex: 0, callPath: [1] } });
    assert.strictEqual(r.statusCode, 403);
    assert.strictEqual(stepCalls.length, 0);
});

test('step: executor notes ride along as a top-level notes array only when present', async () => {
    const app = makeApp({ actionsPub: { seq: SEQ_ACTION } });
    stepResult = { ok: true, result: { text: 'x' }, notes: ['The model tier formula did not give a tier name, so the default tier was used.'] };
    const r = await dispatch({ url: `/${app.id}/actions/seq/step`, orgIds: [ORG], body: { stepIndex: 1 } });
    assert.deepStrictEqual(r.body, { ok: true, result: { text: 'x' }, notes: ['The model tier formula did not give a tier name, so the default tier was used.'] });
});

test('step: an action with a registry kind needs the matching `kind` (409 step_mismatch); a base action answers as before', async () => {
    const app = makeApp({ actionsPub: { seq: SEQ_ACTION, v3: { kind: 'sequence', steps: [{ kind: 'while', expr: 'true', steps: [SEQ_ACTION.steps[1]] }] } } }); const post = (action, body) => dispatch({ url: `/${app.id}/actions/${action}/step`, orgIds: [ORG], body: { stepIndex: 1, ...body } }).then((r) => (r.statusCode === 409 ? r.body.code : r.statusCode));
    assert.deepStrictEqual([await post('v3'), await post('v3', { kind: 'toast' }), await post('v3', { kind: 'create_record' }), await post('seq'), await post('seq', { kind: 'toast' })], ['step_mismatch', 'step_mismatch', 200, 200, 'step_mismatch']);
});
