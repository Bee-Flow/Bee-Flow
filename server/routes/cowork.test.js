/**
 * Route tests for /api/cowork.
 *
 * Two things carry real risk here:
 *
 *   - Ownership. Every path takes an :id from the URL, and the history
 *     endpoint returns whatever that schedule produced — including the model's
 *     output over the user's mail and calendar. A missing ownership check on
 *     GET /:id/runs leaks that to anyone with a valid session and a guessed id.
 *
 *   - The double-run hazard on `startNow`, inherited from /api/ai-tasks: a
 *     fresh row is inserted active with next_run_at = now, so firing it
 *     manually while leaving it on the scheduler makes the next tick run the
 *     same row again. A one-off is deactivated first; a repeating one keeps
 *     its schedule.
 *
 * Stores, auth and the runner are mocked via the Module._resolveFilename
 * harness (same pattern as routes/aiTasks.startNow.test.js) — no DB touched.
 *
 * The request schemas answer a refusal through the terminal error handler,
 * so the harness mounts it after the router, as index.js does.
 *
 * Run: node --test routes/cowork.test.js
 */

const test = require('node:test');
const assert = require('node:assert');
const http = require('node:http');
const Module = require('module');

// ── Fixtures ────────────────────────────────────────────────────────

let betaOn = true;
const { HttpError } = require('../core/http/errors');

const state = {};
function reset() {
    state.created = [];
    state.updates = [];
    state.executed = [];
    state.deleted = [];
    state.listedRuns = [];
    state.statsFor = [];
    state.count = 0;
    state.openRuns = {};
    state.schedules = [];
    state.runRefused = false;
    state.openReviews = {}; state.reviewCalls = [];
}
reset();

// Owned by 'u1'. Anything else asking for it must get a 403.
// A SCHEMA as the store returns it — including the fields that carry text about someone else's mail. `lastResult` is in here deliberately, with a recognisable sentence in it: the "stats leaks no text" test below runs over the values of the answer, so a field that is not in this fixture could leak along unseen. That is exactly what happened with last_result — a real schema field (coworkStore.rowToSchedule) that the fixture did not know.
const OWNED = {
    id: 'cw-1',
    userId: 'u1',
    title: 'Morning digest',
    prompt: 'Summarise overnight',
    isActive: true,
    lastStatus: 'success',
    lastResult: 'Anna Bakker asked about invoice 4471 — reply before Friday.',
    lastRunAt: '2026-09-09T06:00:00.000Z',
    runCount: 42,
    createdAt: '2026-07-08T06:00:00.000Z',
};

const mockCoworkStore = {
    async getSchedules() { return state.schedules.map(x => ({ ...x })); },
    async getOpenRunStarts() { return { ...state.openRuns }; },
    async getOpenRunStart(id) { return state.openRuns[id] || null; },
    async getRunStats(id) {
        state.statsFor.push(id);
        return { total: 12, success: 10, failed: 2, avgDurationMs: 72000 };
    },
    async getScheduleCount() { return state.count; },
    async createSchedule(args) {
        state.created.push(args);
        return { ...OWNED, ...args, id: 'cw-1', isActive: true };
    },
    async updateSchedule(id, patch) { state.updates.push({ id, patch }); return true; },
    async getSchedule(id) {
        if (mt.stored && id === mt.stored.id) return { ...mt.stored };
        if (id === 'cw-ev') return { ...EVENT };
        if (id === 'cw-clock') return { ...CLOCK };
        return id === OWNED.id ? { ...OWNED } : null;
    },
    async deleteSchedule(id) { state.deleted.push(id); return true; },
    async listRuns(id, opts) {
        state.listedRuns.push({ id, opts });
        return [{ id: 'run-1', status: 'success', result: 'private output' }];
    },
    async getRunCount() { return 1; },
    async getOpenReviewCounts() { return { ...state.openReviews }; },
    async countOpenReviews(id) { return state.openReviews[id] || 0; },
};

// The review use case has its own tests (usecases/coworkReview.test.js): here only what the route hands it.
const mockReview = { async handleRunReview(args) { state.reviewCalls.push(args); return { run: null, followUpRunId: args.action === 'answer' ? 'f1' : null }; } };

const composeCalls = [];
const mockCompose = {
    async composeCowork(args) {
        composeCalls.push(args);
        return { title: 'T', prompt: 'P', repeatInterval: 'daily', timeOfDay: '08:00', agentId: null, composed: true };
    },
};

const MOCKS = {
    '../stores/coworkStore': mockCoworkStore,
    '../core/cowork/coworkCompose': mockCompose,
    '../usecases/coworkReview.mts': mockReview,
    // routes/cowork.js requires this lazily inside the handler.
    './coworkCompose': mockCompose,
    '../stores/agentStore': {
        async getAgent(id) { return { id, owner_id: 'u1', name: 'A' }; }, async getPublishedAgentsForUser() { return []; },
        async getAgents() {
            return [
                { id: 'a-mine', owner_id: 'u1', name: 'Mine', description: 'd' },
                { id: 'a-system', owner_id: 'system', name: 'System agent' },
            ];
        },
    },
    '../stores/configStore': { async getConfig() { return null; } }, '../auth/audience': { async resolveUserGroups() { return []; } },
    '../core/cowork/coworkRunner': {
        // Claims the run and answers whether it did; its own tests are core/cowork/coworkRunner.runNow.pg.test.js.
        async runNow(schedule) {
            if (state.runRefused) return false;
            state.executed.push({ id: schedule.id, isActive: schedule.isActive });
            return true;
        },
    },
    '../core/entitlements/betaFeatures': { async userHasBetaFeature() { return betaOn; } },
    // routes/cowork.js requires this lazily; its own tests are automation/subscriptionSync.cowork.test.js.
    '../automation/subscriptionSync': {
        async assertMailTriggerReady(userId, trigger) {
            mt.asserted.push({ userId, trigger });
            if (mt.notConnected) throw new HttpError(409, 'mail_not_connected', 'Connect first');
        },
        async syncCoworkMailTrigger(schedule) {
            if (mt.syncFails) throw new HttpError(409, 'mail_not_connected', 'Connect first');
            mt.synced.push(schedule);
        },
        async revokeCoworkMailTrigger(id) { mt.revoked.push(id); },
        async connectedMailProviders(userId) { return userId === 'u1' ? ['msgraph'] : []; },
    },
    '../auth/permissions': {
        requireAuth: (req, res, next) => {
            if (!req.session?.user) return res.status(401).json({ error: 'Unauthorized' });
            next();
        },
    },
};

const MOCK_IDS = {};
for (const [request, exportsObj] of Object.entries(MOCKS)) {
    const mockId = `mock:cowork:${request}`;
    MOCK_IDS[request] = mockId;
    require.cache[mockId] = { id: mockId, filename: mockId, loaded: true, exports: exportsObj };
}
const originalResolve = Module._resolveFilename;
Module._resolveFilename = function (request, parent, ...rest) {
    if (Object.prototype.hasOwnProperty.call(MOCK_IDS, request)) return MOCK_IDS[request];
    return originalResolve.call(this, request, parent, ...rest);
};

const express = require('express');
const router = require('./cowork');
const { terminalErrorHandler } = require('../core/http/terminalErrorHandler');

// ── HTTP harness ────────────────────────────────────────────────────

let server;
let baseUrl;

test.before(async () => {
    const app = express();
    app.use(express.json());
    app.use((req, res, next) => {
        const uid = req.headers['x-test-user'];
        if (uid) req.session = { isAuthenticated: true, user: { id: uid } };
        next();
    });
    app.use('/api/cowork', router);
    app.use(terminalErrorHandler);
    server = http.createServer(app);
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    baseUrl = `http://127.0.0.1:${server.address().port}/api/cowork`;
});

test.after(async () => {
    await new Promise((resolve) => server.close(resolve));
});

async function call(path, { method = 'GET', body, user = 'u1' } = {}) {
    const res = await fetch(`${baseUrl}${path}`, {
        method,
        headers: {
            ...(user ? { 'x-test-user': user } : {}),
            ...(body ? { 'content-type': 'application/json' } : {}),
        },
        ...(body ? { body: JSON.stringify(body) } : {}),
    });
    return { status: res.status, json: await res.json().catch(() => null) };
}

const flush = () => new Promise((resolve) => setImmediate(() => setImmediate(resolve)));

const BASE = { title: 'Morning digest', prompt: 'Summarise overnight', nextRunAt: new Date().toISOString() };

// ── Auth + ownership ────────────────────────────────────────────────

test('every route needs a session', async () => {
    for (const [path, method] of [
        ['', 'GET'], ['', 'POST'], ['/cw-1', 'PUT'], ['/cw-1', 'DELETE'],
        ['/cw-1/toggle', 'POST'], ['/cw-1/run-now', 'POST'], ['/cw-1/runs', 'GET'],
        ['/cw-1/stats', 'GET'],
    ]) {
        const r = await call(path, { method, user: null });
        assert.strictEqual(r.status, 401, `${method} ${path || '/'} should be 401 without a session`);
    }
});

test('run history is refused to anyone but the owner', async () => {
    reset();
    const r = await call('/cw-1/runs', { user: 'someone-else' });
    assert.strictEqual(r.status, 403);
    assert.deepStrictEqual(state.listedRuns, [], 'must not read the runs before the ownership check');
});

test('the owner gets the run history', async () => {
    reset();
    const r = await call('/cw-1/runs', { user: 'u1' });
    assert.strictEqual(r.status, 200);
    assert.strictEqual(r.json.runs.length, 1);
    assert.strictEqual(r.json.total, 1);
});

test('the run history pages as the web asks, and refuses what it used to clamp', async () => {
    reset();
    const ok = await call('/cw-1/runs?limit=25&offset=50');
    assert.strictEqual(ok.status, 200);
    assert.deepStrictEqual(state.listedRuns[0].opts, { limit: 25, offset: 50 });

    for (const qs of ['limit=500', 'limit=abc', 'offset=-1', 'limt=5']) {
        const r = await call(`/cw-1/runs?${qs}`);
        assert.strictEqual(r.status, 400, qs);
    }
});

test('a missing schedule is 404, not 500', async () => {
    const r = await call('/nope/runs', { user: 'u1' });
    assert.strictEqual(r.status, 404);
});

test('mutations are refused to non-owners', async () => {
    reset();
    for (const [path, method] of [['/cw-1', 'PUT'], ['/cw-1', 'DELETE'], ['/cw-1/toggle', 'POST'], ['/cw-1/run-now', 'POST']]) {
        const r = await call(path, { method, body: method === 'PUT' ? { title: 'x' } : undefined, user: 'someone-else' });
        assert.strictEqual(r.status, 403, `${method} ${path} should be 403`);
    }
    await flush();
    assert.deepStrictEqual(state.executed, [], 'a non-owner must never start a run');
    assert.deepStrictEqual(state.deleted, []);
});

// ── Validation ──────────────────────────────────────────────────────

test('title, prompt and nextRunAt are required', async () => {
    reset();
    assert.strictEqual((await call('', { method: 'POST', body: { prompt: 'p', nextRunAt: 'x' } })).status, 400);
    assert.strictEqual((await call('', { method: 'POST', body: { title: 't', nextRunAt: 'x' } })).status, 400);
    assert.strictEqual((await call('', { method: 'POST', body: { title: 't', prompt: 'p' } })).status, 400);
    assert.deepStrictEqual(state.created, []);
});

test('an unknown repeat interval is rejected', async () => {
    reset();
    const r = await call('', { method: 'POST', body: { ...BASE, repeatInterval: 'fortnightly' } });
    assert.strictEqual(r.status, 400);
    assert.match(r.json.error, /repeatInterval/);
});

test('an unknown timezone is rejected — it would silently break the tick', async () => {
    reset();
    const r = await call('', { method: 'POST', body: { ...BASE, timezone: 'Mars/Olympus' } });
    assert.strictEqual(r.status, 400);
    assert.match(r.json.error, /timezone/i);
});

test('the schedule limit is enforced before anything is created', async () => {
    reset();
    state.count = 10;
    const r = await call('', { method: 'POST', body: BASE });
    assert.strictEqual(r.status, 400);
    assert.match(r.json.error, /the most you can have/);
    assert.deepStrictEqual(state.created, []);
});

// ── startNow: the double-run hazard ─────────────────────────────────

test('without startNow nothing runs — it is only scheduled', async () => {
    reset();
    assert.strictEqual((await call('', { method: 'POST', body: BASE })).status, 200);
    await flush();
    assert.deepStrictEqual(state.executed, []);
    assert.deepStrictEqual(state.updates, []);
});

test('startNow on a one-off takes it off the scheduler before firing', async () => {
    reset();
    assert.strictEqual((await call('', { method: 'POST', body: { ...BASE, startNow: true } })).status, 200);
    await flush();
    assert.deepStrictEqual(state.updates, [{ id: 'cw-1', patch: { isActive: false, inactiveReason: 'ended' } }]);
    assert.strictEqual(state.executed.length, 1);
    assert.strictEqual(state.executed[0].isActive, false);
});

test('startNow on a repeating one keeps it active and keeps its schedule', async () => {
    reset();
    const r = await call('', { method: 'POST', body: { ...BASE, repeatInterval: 'daily', startNow: true } });
    assert.strictEqual(r.status, 200);
    await flush();
    assert.deepStrictEqual(state.updates, [], 'a repeating schedule stays on the scheduler');
    assert.strictEqual(state.executed.length, 1);
});

test('startNow is a boolean: "true" is refused, not a 200 that starts nothing', async () => {
    // It used to fire only for a literal true and answer anything else with
    // a 200, so a repeating item asked to start now ran an interval late.
    reset();
    const r = await call('', { method: 'POST', body: { ...BASE, startNow: 'true' } });
    assert.strictEqual(r.status, 400);
    assert.strictEqual(r.json.error, 'startNow is true or false.');
    await flush();
    assert.deepStrictEqual(state.executed, []);
    assert.deepStrictEqual(state.created, [], 'nothing is scheduled either');
});

test('startNow: false schedules without running', async () => {
    reset();
    assert.strictEqual((await call('', { method: 'POST', body: { ...BASE, startNow: false } })).status, 200);
    await flush();
    assert.deepStrictEqual(state.executed, []);
    assert.strictEqual(state.created.length, 1);
});

// ── Schedule vocabulary ─────────────────────────────────────────────

test('a weekday that is not one is refused, instead of turning "Mon and Tue" into every day', async () => {
    // ['ma', 'di'] used to normalise to no days at all: stored as null, so a
    // daily item ran every day and a non-repeating one became a one-off.
    reset();
    const r = await call('', { method: 'POST', body: { ...BASE, repeatInterval: 'daily', daysOfWeek: ['ma', 'di'] } });
    assert.strictEqual(r.status, 400);
    assert.match(r.json.error, /"ma" is not a weekday/);
    assert.deepStrictEqual(state.created, []);
});

test('weekday tokens and English names are accepted and stored as tokens', async () => {
    reset();
    const r = await call('', { method: 'POST', body: { ...BASE, daysOfWeek: ['Monday', 'tues', 'mon', 'FRI'] } });
    assert.strictEqual(r.status, 200);
    assert.deepStrictEqual(state.created[0].daysOfWeek, ['mon', 'tue', 'fri']);
});

test('a word that merely starts like a weekday is not one', async () => {
    reset();
    const r = await call('', { method: 'POST', body: { ...BASE, daysOfWeek: ['month'] } });
    assert.strictEqual(r.status, 400);
});

test('an empty day list still means "no day restriction"', async () => {
    reset();
    await call('', { method: 'POST', body: { ...BASE, daysOfWeek: [] } });
    assert.strictEqual(state.created[0].daysOfWeek, null);
});

test('nextRunAt must be a timestamp with a zone, not text Postgres guesses at', async () => {
    reset();
    for (const nextRunAt of ['tomorrow', '2026-09-24 08:00']) {
        const r = await call('', { method: 'POST', body: { ...BASE, nextRunAt } });
        assert.strictEqual(r.status, 400, nextRunAt);
        assert.ok(r.json.details.some((d) => d.path === 'body.nextRunAt'));
    }
    assert.deepStrictEqual(state.created, []);
});

test('timeOfDay must be a real 24-hour time', async () => {
    reset();
    const bad = await call('', { method: 'POST', body: { ...BASE, timeOfDay: '25:99' } });
    assert.strictEqual(bad.status, 400);
    await call('', { method: 'POST', body: { ...BASE, timeOfDay: '07:30' } });
    assert.strictEqual(state.created[0].timeOfDay, '07:30');
});

test('an unknown key is refused by name', async () => {
    reset();
    const r = await call('', { method: 'POST', body: { ...BASE, repeat: 'daily' } });
    assert.strictEqual(r.status, 400);
    assert.match(r.json.error, /repeat/);
    assert.deepStrictEqual(state.created, []);
});

test('the Work composer\'s own payload is accepted as it is sent', async () => {
    reset();
    const r = await call('', {
        method: 'POST',
        body: {
            title: 'Weekoverzicht', prompt: 'Vat mijn week samen', nextRunAt: '2026-09-28T07:00:00.000Z',
            repeatInterval: 'weekly', modelTier: 'auto', timezone: 'Europe/Amsterdam',
            daysOfWeek: ['mon'], timeOfDay: '09:00', agentId: 'a-mine', enabledApps: ['gmail'],
        },
    });
    assert.strictEqual(r.status, 200);
    assert.strictEqual(state.created[0].modelTier, 'auto');
});

test('an update cannot blank the title or the prompt', async () => {
    reset();
    for (const body of [{ title: '  ' }, { prompt: '' }]) {
        const r = await call('/cw-1', { method: 'PUT', body });
        assert.strictEqual(r.status, 400, JSON.stringify(body));
    }
    assert.deepStrictEqual(state.updates, []);
});

test('the edit form\'s own payload is accepted as it is sent', async () => {
    reset();
    const r = await call('/cw-1', {
        method: 'PUT',
        body: {
            title: 'Renamed', prompt: 'P', repeatInterval: null, daysOfWeek: null,
            nextRunAt: '2026-09-28T07:00:00.000Z', timeOfDay: null, agentId: null, enabledApps: null,
        },
    });
    assert.strictEqual(r.status, 200);
    assert.strictEqual(state.updates[0].patch.title, 'Renamed');
});

test('toggle and run-now take no body', async () => {
    reset();
    const r = await call('/cw-1/toggle', { method: 'POST', body: { isActive: true } });
    assert.strictEqual(r.status, 400);
    assert.deepStrictEqual(state.updates, []);
});

// ── run-now ─────────────────────────────────────────────────────────

test('run-now refuses to stack a second run on a running schedule', async () => {
    reset();
    const original = mockCoworkStore.getSchedule;
    mockCoworkStore.getSchedule = async () => ({ ...OWNED, lastStatus: 'running' });
    try {
        const r = await call('/cw-1/run-now', { method: 'POST' });
        assert.strictEqual(r.status, 400);
        await flush();
        assert.deepStrictEqual(state.executed, []);
    } finally {
        mockCoworkStore.getSchedule = original;
    }
});

test('run-now answers once the run is claimed, and refuses one that another press or the tick got first', async () => {
    reset();
    const r = await call('/cw-1/run-now', { method: 'POST' });
    assert.deepStrictEqual([r.status, r.json.success, state.executed.length], [200, true, 1]);
    state.runRefused = true;
    const second = await call('/cw-1/run-now', { method: 'POST' });
    assert.deepStrictEqual([second.status, second.json.code, state.executed.length], [400, 'cowork_running', 1]);
});

test('run-now refuses a mail-trigger item: there is no mail to run on', async () => {
    reset();
    const original = mockCoworkStore.getSchedule;
    mockCoworkStore.getSchedule = async () => ({ ...OWNED, triggerKind: 'app_event', trigger: { provider: 'gmail', event: 'mail.new' } });
    try {
        const r = await call('/cw-1/run-now', { method: 'POST' });
        assert.strictEqual(r.status, 400);
        assert.strictEqual(r.json.code, 'run_now_not_supported');
        await flush();
        assert.deepStrictEqual(state.executed, []);
    } finally {
        mockCoworkStore.getSchedule = original;
    }
});

// ── compose ─────────────────────────────────────────────────────────

test('compose returns a spec and creates nothing', async () => {
    reset();
    composeCalls.length = 0;
    const r = await call('/compose', { method: 'POST', body: { brief: 'elke ochtend een goede morgen' } });
    assert.strictEqual(r.status, 200);
    assert.strictEqual(r.json.repeatInterval, 'daily');
    assert.deepStrictEqual(state.created, [], 'compose must not schedule anything');
});

test('compose rejects an empty brief', async () => {
    const r = await call('/compose', { method: 'POST', body: { brief: '   ' } });
    assert.strictEqual(r.status, 400);
});

test('compose only offers agents the create call would accept', async () => {
    reset();
    composeCalls.length = 0;
    const r = await call('/compose', { method: 'POST', body: { brief: 'iets' } });
    const ids = composeCalls[0].agents.map(a => a.id);
    assert.deepStrictEqual([ids, r.json.agentChoices], [['a-mine'], [{ id: 'a-mine', name: 'Mine' }]], 'system agents are not assignable and must not be offered; the confirm card may offer the rest');
});

test('compose falls back to a sane timezone rather than 400ing on a bad one', async () => {
    reset();
    composeCalls.length = 0;
    const r = await call('/compose', { method: 'POST', body: { brief: 'iets', timezone: 'Mars/Olympus' } });
    assert.strictEqual(r.status, 200, 'a bad clock hint should not block composing');
    assert.strictEqual(composeCalls[0].timezone, 'Europe/Amsterdam');
});

test('compose keeps a known timezone', async () => {
    reset();
    composeCalls.length = 0;
    await call('/compose', { method: 'POST', body: { brief: 'iets', timezone: 'America/New_York' } });
    assert.strictEqual(composeCalls[0].timezone, 'America/New_York');
});

// ── toggle ──────────────────────────────────────────────────────────

test('GET /:id returns the schedule so a result can find its way back', async () => {
    // The notification a finished run produces needs the agent + conversation
    // to know whether to continue in that agent's chat or in direct chat.
    reset();
    const r = await call('/cw-1');
    assert.strictEqual(r.status, 200);
    assert.strictEqual(r.json.id, 'cw-1');
});

test('GET /:id is ownership-checked like every other :id route', async () => {
    reset();
    const mine = await call('/cw-1', { user: 'u2' });
    assert.strictEqual(mine.status, 403, 'someone else must not read my schedule');
    const missing = await call('/nope');
    assert.strictEqual(missing.status, 404);
    const anon = await call('/cw-1', { user: null });
    assert.strictEqual(anon.status, 401);
});

test('enabledApps: a per-item app list is stored on create', async () => {
    reset();
    const r = await call('/', {
        method: 'POST',
        body: { ...BASE, enabledApps: ['gmail', 'google-calendar'] },
    });
    assert.strictEqual(r.status, 200);
    assert.deepStrictEqual(state.created[0].enabledApps, ['gmail', 'google-calendar']);
});

test('enabledApps: absent means "follow the workspace list", not "no apps"', async () => {
    reset();
    await call('/', { method: 'POST', body: { ...BASE } });
    assert.strictEqual(state.created[0].enabledApps, null);
});

test('enabledApps: an empty list is a real answer and survives', async () => {
    // "this one may touch nothing" must not collapse into "unset".
    reset();
    await call('/', { method: 'POST', body: { ...BASE, enabledApps: [] } });
    assert.deepStrictEqual(state.created[0].enabledApps, []);
});

test('enabledApps: junk is rejected, duplicates and blanks are cleaned', async () => {
    reset();
    const bad = await call('/', {
        method: 'POST',
        body: { ...BASE, enabledApps: 'gmail' },
    });
    assert.strictEqual(bad.status, 400);

    // A non-string entry used to be dropped in silence: [7] stored "no apps".
    const junk = await call('/', {
        method: 'POST',
        body: { ...BASE, enabledApps: ['gmail', 7] },
    });
    assert.strictEqual(junk.status, 400);
    assert.deepStrictEqual(state.created, []);

    await call('/', {
        method: 'POST',
        body: { ...BASE, enabledApps: ['gmail', 'gmail', '  ', ' onedrive '] },
    });
    assert.deepStrictEqual(state.created[0].enabledApps, ['gmail', 'onedrive']);
});

test('enabledApps: PUT can set a list and hand it back to the workspace default', async () => {
    reset();
    await call('/cw-1', { method: 'PUT', body: { enabledApps: ['gmail'] } });
    assert.deepStrictEqual(state.updates[0].patch.enabledApps, ['gmail']);

    reset();
    await call('/cw-1', { method: 'PUT', body: { enabledApps: null } });
    assert.strictEqual(state.updates[0].patch.enabledApps, null);
    reset(); await call('/cw-1', { method: 'PUT', body: { monthlyBudget: 5 } }); // the item budget is saved too
    assert.strictEqual(state.updates[0].patch.monthlyBudget, 5);

    // Untouched by a PUT that says nothing about apps.
    reset();
    await call('/cw-1', { method: 'PUT', body: { title: 'Renamed' } });
    assert.strictEqual(state.updates[0].patch.enabledApps, undefined);
});

test('toggle flips the active flag and reports the new value', async () => {
    reset();
    const r = await call('/cw-1/toggle', { method: 'POST' });
    assert.strictEqual(r.status, 200);
    assert.strictEqual(r.json.isActive, false, 'OWNED starts active, so toggling pauses it');
    assert.deepStrictEqual(state.updates, [{ id: 'cw-1', patch: { isActive: false, inactiveReason: 'owner' } }]);
});

// ── CW-06: currentRunStartedAt ──────────────────────────────────────
//
// "Running since 08:00:04" is a statement about the run that is open RIGHT NOW, so it should come from the open history rows — not from lastStatus. The payload
// may only gain: nothing that the Expo app reads changes its name.

test('GET / carries the start time of each open run, and null for the rest', async () => {
    reset();
    state.schedules = [
        { ...OWNED, id: 'cw-running' },
        { ...OWNED, id: 'cw-idle' },
    ];
    state.openRuns = { 'cw-running': '2026-09-10T08:00:04.000Z' };

    const r = await call('');
    assert.strictEqual(r.status, 200);
    const byId = Object.fromEntries(r.json.schedules.map(s => [s.id, s]));
    assert.strictEqual(byId['cw-running'].currentRunStartedAt, '2026-09-10T08:00:04.000Z');
    assert.strictEqual(byId['cw-idle'].currentRunStartedAt, null,
        'a schedule with nothing open says so explicitly — the field is always present');
});

test('GET / keeps every field it already sent — the field is added, nothing renamed', async () => {
    // The Expo app reads this payload; a rename here is a broken APK
    // without a red test. Therefore: everything that the store delivers comes out
    // unchanged, plus the new field.
    reset();
    state.schedules = [{ ...OWNED }];
    const r = await call('');
    for (const [k, v] of Object.entries(OWNED)) {
        assert.deepStrictEqual(r.json.schedules[0][k], v, `${k} must survive the enrichment`);
    }
    assert.ok('currentRunStartedAt' in r.json.schedules[0]);
});

test('GET /:id carries currentRunStartedAt too', async () => {
    reset();
    state.openRuns = { 'cw-1': '2026-09-10T08:00:04.000Z' };
    const r = await call('/cw-1');
    assert.strictEqual(r.status, 200);
    assert.strictEqual(r.json.currentRunStartedAt, '2026-09-10T08:00:04.000Z');

    reset();
    const idle = await call('/cw-1');
    assert.strictEqual(idle.json.currentRunStartedAt, null);
});

// ── CW-11: GET /:id/stats ───────────────────────────────────────────

test('the stats route is ownership-checked exactly like the run history', async () => {
    reset();
    const other = await call('/cw-1/stats', { user: 'someone-else' });
    assert.strictEqual(other.status, 403, 'someone else must not read my figures');
    assert.deepStrictEqual(state.statsFor, [],
        'must not aggregate before the ownership check');

    const missing = await call('/nope/stats');
    assert.strictEqual(missing.status, 404);

    const anon = await call('/cw-1/stats', { user: null });
    assert.strictEqual(anon.status, 401);
});

test('the owner gets the aggregate plus the schedule\'s own lifetime figures', async () => {
    reset();
    const r = await call('/cw-1/stats');
    assert.strictEqual(r.status, 200);
    assert.deepStrictEqual(state.statsFor, ['cw-1']);
    assert.strictEqual(r.json.total, 12);
    assert.strictEqual(r.json.success, 10);
    assert.strictEqual(r.json.failed, 2);
    assert.strictEqual(r.json.avgDurationMs, 72000);
    // "Run 42 times · since 8 July" comes from the SCHEMA, not from the
    // stored rows: the retention sweep shrinks `total` after 90 days, but not run_count.
    assert.strictEqual(r.json.runCount, 42);
    assert.strictEqual(r.json.createdAt, '2026-07-08T06:00:00.000Z');
});

test('a broken open-runs query costs the live times, not the whole list', async () => {
    // The .catch on getOpenRunStarts was there unguarded: without it, one broken query
    // turns the whole list into a 500, and the user sees nothing of their work any more because "running since …" could not be computed.
    // To be fair: this is the same kind of fail-open that is closed elsewhere in this batch — "unknown" becomes "nothing running" here. That is
    // the right direction here (the screen claims no live run, and the row itself still says what the status is), but the choice should be visible
    // rather than sitting in a silent .catch.
    reset();
    state.schedules = [{ ...OWNED, id: 'cw-1' }];
    const original = mockCoworkStore.getOpenRunStarts;
    mockCoworkStore.getOpenRunStarts = async () => { throw new Error('db down'); };
    try {
        const r = await call('/');
        assert.strictEqual(r.status, 200, 'de lijst blijft leesbaar');
        assert.strictEqual(r.json.schedules.length, 1);
        assert.strictEqual(r.json.schedules[0].currentRunStartedAt, null,
            'geen verzonnen starttijd, en het veld blijft bestaan');
    } finally {
        mockCoworkStore.getOpenRunStarts = original;
    }
});

test('a broken open-run query costs one item its live time, not its detail', async () => {
    reset();
    const original = mockCoworkStore.getOpenRunStart;
    mockCoworkStore.getOpenRunStart = async () => { throw new Error('db down'); };
    try {
        const r = await call('/cw-1');
        assert.strictEqual(r.status, 200);
        assert.strictEqual(r.json.currentRunStartedAt, null);
    } finally {
        mockCoworkStore.getOpenRunStart = original;
    }
});

test('the stats answer carries a cost only as the usage ledger measured it, never a figure nobody measured', async () => {
    // CW-12: an empty field would reach the screen as "€ 0.00 this month". The cost is the ledger's pricing of each
    // model call (usecases/coworkCosts.mts, which has its own tests); unreadable is null, never zero.
    reset();
    const r = await call('/cw-1/stats');
    assert.strictEqual(r.json.costThisMonth, null);
    for (const key of Object.keys(r.json)) assert.ok(key === 'costThisMonth' || !/cost|token|eur|price/i.test(key), `${key} claims a figure nothing measures`);
});

test('the stats route never returns run results, only counts', async () => {
    // The same reason why /runs is ownership-checked: the result concerns someone else's mail and calendar. An aggregate should not carry text.
    reset();
    const r = await call('/cw-1/stats');
    for (const v of Object.values(r.json)) {
        assert.ok(typeof v !== 'string' || /^\d{4}-\d{2}-\d{2}T/.test(v),
            `unexpected free text in the stats answer: ${v}`);
    }
});

test('the stats route names its fields, rather than spreading the schedule', async () => {
    // The previous test looks at VALUES, and so covers only the fields that
    // this fixture happens to fill. This one looks at the KEYS: the answer is an
    // enumeration, not a pass-through. That way a column that is added to cowork_schedules next year stays out of this aggregate — the same allow-list rule as for outgoing payloads.
    reset();
    const r = await call('/cw-1/stats');
    assert.deepStrictEqual(
        Object.keys(r.json).sort(),
        ['avgDurationMs', 'costThisMonth', 'createdAt', 'failed', 'runCount', 'success', 'total'],
    );
});

test('the stats route does not carry the last result along', async () => {
    // last_result is a real schema field with the text of the last run in it.
    // It is in the fixture, so it can only be missing here because the route does not pass it on.
    reset();
    const r = await call('/cw-1/stats');
    assert.strictEqual(r.json.lastResult, undefined);
    assert.ok(!JSON.stringify(r.json).includes('Anna Bakker'), 'run text reached the aggregate');
});


// ── Event-triggered items (triggerKind 'app_event': an agent that starts on a new mail) ──
//
// The subscription half (automation/subscriptionSync) is mocked: its own tests
// are automation/subscriptionSync.cowork.test.js. Here: validation, the
// agent_routines gate, what is stored, and when sync / revoke are called.

const mt = { synced: [], revoked: [], asserted: [], notConnected: false, syncFails: false, stored: null };
function resetMt() {
    reset();
    Object.assign(mt, { synced: [], revoked: [], asserted: [], notConnected: false, syncFails: false, stored: null });
    betaOn = true;
}
const EVENT = { id: 'cw-ev', userId: 'u1', title: 'Inbox agent', prompt: 'Handle it', isActive: true, agentId: 'a1', triggerKind: 'app_event', trigger: { provider: 'gmail', event: 'mail.new', filter: { from: 'x@y.nl' } }, nextRunAt: null, lastStatus: 'pending' };
const CLOCK = { id: 'cw-clock', userId: 'u1', title: 'Digest', prompt: 'P', isActive: true, agentId: null, triggerKind: 'schedule', trigger: null, nextRunAt: '2026-09-10T08:00:00.000Z', lastStatus: 'pending' };

const TRIGGER = { provider: 'gmail', event: 'mail.new', filter: { from: 'boss@x.nl', hasAttachment: true } };
const CREATE = { title: 'Inbox agent', prompt: 'Handle it', agentId: 'a1', triggerKind: 'app_event', trigger: TRIGGER };

test('create: stores an event item without a clock and syncs its subscription', async () => {
    resetMt();
    const r = await call('/', { method: 'POST', body: CREATE });
    assert.strictEqual(r.status, 200);
    assert.strictEqual(state.created[0].triggerKind, 'app_event');
    assert.deepStrictEqual(state.created[0].trigger, TRIGGER);
    assert.strictEqual(state.created[0].nextRunAt, null);
    assert.strictEqual(state.created[0].agentId, 'a1');
    assert.strictEqual(mt.synced.length, 1);
    assert.strictEqual(r.json.triggerKind, 'app_event');
    assert.deepStrictEqual(r.json.trigger, TRIGGER);
    assert.strictEqual(mt.asserted.length, 1, 'connection is checked before anything is stored');
});

test('create: an event item needs an agent and a trigger, and takes no startNow', async () => {
    resetMt();
    for (const body of [
        { ...CREATE, agentId: undefined },
        { ...CREATE, trigger: undefined },
        { ...CREATE, startNow: true },
    ]) {
        const r = await call('/', { method: 'POST', body });
        assert.strictEqual(r.status, 400, JSON.stringify(body));
    }
    assert.strictEqual(state.created.length, 0);
});

test('create: a clock item still needs nextRunAt and takes no trigger', async () => {
    resetMt();
    assert.strictEqual((await call('/', { method: 'POST', body: { title: 't', prompt: 'p' } })).status, 400);
    const withTrigger = await call('/', { method: 'POST', body: { title: 't', prompt: 'p', nextRunAt: new Date().toISOString(), trigger: TRIGGER } });
    assert.strictEqual(withTrigger.status, 400);
    const ok = await call('/', { method: 'POST', body: { title: 't', prompt: 'p', nextRunAt: new Date().toISOString() } });
    assert.strictEqual(ok.status, 200);
    assert.strictEqual(state.created[0].triggerKind, 'schedule');
    assert.strictEqual(mt.synced.length, 0, 'a clock item never touches subscriptions');
});

test('create: provider, event and the shape of the trigger are checked', async () => {
    resetMt();
    for (const trigger of [
        { provider: 'github', event: 'mail.new' },
        { provider: 'gmail', event: 'label.added' },
        { provider: 'gmail', event: 'mail.new', extra: 1 },
        { provider: 'gmail', event: 'mail.new', filter: 'from:x' },
    ]) {
        const r = await call('/', { method: 'POST', body: { ...CREATE, trigger } });
        assert.strictEqual(r.status, 400, JSON.stringify(trigger));
    }
});

test('create: an Outlook shared mailbox must be an address', async () => {
    resetMt();
    const bad = await call('/', { method: 'POST', body: { ...CREATE, trigger: { provider: 'msgraph', event: 'mail.new', filter: { mailbox: 'team' } } } });
    assert.strictEqual(bad.status, 400);
    assert.strictEqual(bad.json.error?.code ?? bad.json.code, 'invalid_mailbox');
    const ok = await call('/', { method: 'POST', body: { ...CREATE, trigger: { provider: 'msgraph', event: 'mail.new', filter: { mailbox: 'team@contoso.com' } } } });
    assert.strictEqual(ok.status, 200);
});

test('create: gated like an agent item (agent_routines)', async () => {
    resetMt();
    betaOn = false;
    const r = await call('/', { method: 'POST', body: CREATE });
    assert.strictEqual(r.status, 403);
    assert.strictEqual(state.created.length, 0);
});

test('create: a mail account that is not connected is a 409 and nothing is stored', async () => {
    resetMt();
    mt.notConnected = true;
    const r = await call('/', { method: 'POST', body: CREATE });
    assert.strictEqual(r.status, 409);
    assert.strictEqual(r.json.error?.code ?? r.json.code, 'mail_not_connected');
    assert.strictEqual(state.created.length, 0);
});

test('create: when the sync fails the half-made item is removed again', async () => {
    resetMt();
    mt.syncFails = true;
    const r = await call('/', { method: 'POST', body: CREATE });
    assert.strictEqual(r.status, 409);
    assert.deepStrictEqual(state.deleted, ['cw-1']);
});

test('update: changing the trigger re-syncs and clears the clock fields', async () => {
    resetMt();
    const trigger = { provider: 'msgraph', event: 'mail.new', filter: { mailbox: 'me' } };
    const r = await call('/cw-ev', { method: 'PUT', body: { trigger } });
    assert.strictEqual(r.status, 200);
    assert.deepStrictEqual(r.json, { success: true, triggerKind: 'app_event', trigger });
    const patch = state.updates[0].patch;
    assert.deepStrictEqual(patch.trigger, trigger);
    assert.strictEqual(patch.nextRunAt, null);
    assert.strictEqual(mt.synced.length, 1);
});

test('update: a clock item becomes an event item, but only with an agent', async () => {
    resetMt();
    const noAgent = await call('/cw-clock', { method: 'PUT', body: { triggerKind: 'app_event', trigger: TRIGGER } });
    assert.strictEqual(noAgent.status, 400);
    const ok = await call('/cw-clock', { method: 'PUT', body: { triggerKind: 'app_event', trigger: TRIGGER, agentId: 'a1' } });
    assert.strictEqual(ok.status, 200);
    assert.strictEqual(state.updates[0].patch.triggerKind, 'app_event');
    assert.strictEqual(state.updates[0].patch.nextRunAt, null);
    assert.strictEqual(mt.synced.length, 1);
});

test('update: back to the clock needs a nextRunAt, drops the trigger and revokes the subscription', async () => {
    resetMt();
    const missing = await call('/cw-ev', { method: 'PUT', body: { triggerKind: 'schedule' } });
    assert.strictEqual(missing.status, 400);
    const ok = await call('/cw-ev', { method: 'PUT', body: { triggerKind: 'schedule', nextRunAt: new Date().toISOString() } });
    assert.strictEqual(ok.status, 200);
    assert.strictEqual(state.updates[0].patch.triggerKind, 'schedule');
    assert.strictEqual(state.updates[0].patch.trigger, null);
    assert.strictEqual(mt.synced.length, 1, 'sync sees a clock item and revokes');
});

test('update: an event item cannot lose its agent', async () => {
    resetMt();
    const r = await call('/cw-ev', { method: 'PUT', body: { agentId: null } });
    assert.strictEqual(r.status, 400);
});

test('PUT: quick resume checks the reason and the mailbox before making any change', async () => {
    resetMt();
    const body = { isActive: true, resumeFrom: 'owner' };
    for (const [inactiveReason, offline, status] of /** @type {const} */ ([['budget', false, 409], ['owner', true, 409], ['owner', false, 200]])) {
        mt.stored = { ...EVENT, isActive: false, inactiveReason };
        mt.notConnected = offline;
        assert.strictEqual((await call('/cw-ev', { method: 'PUT', body })).status, status);
        assert.strictEqual(state.updates.length, Number(status === 200));
        assert.strictEqual(mt.synced.length, state.updates.length);
        if (inactiveReason !== 'owner') assert.strictEqual(mt.asserted.length, 0);
    }
    assert.deepStrictEqual([state.updates[0].patch.isActive, state.updates[0].patch.resumeFrom], [true, undefined]);
});

test('toggle: pause revokes via sync, resume checks the connection first', async () => {
    resetMt();
    const paused = await call('/cw-ev/toggle', { method: 'POST' });
    assert.strictEqual(paused.status, 200);
    assert.strictEqual(mt.synced[0].isActive, false);
    assert.strictEqual(mt.asserted.length, 0, 'pausing never needs the mailbox');

    resetMt();
    mt.stored = { ...EVENT, isActive: false };
    mt.notConnected = true;
    // loadOwned reads the stored (paused) item: resuming it needs the mailbox.
    const resumed = await call('/cw-ev/toggle', { method: 'POST' });
    assert.strictEqual(resumed.status, 409);
    assert.strictEqual(state.updates.length, 0);
});

test('PUT: losing agent access allows pausing only, through either set of controls', async () => {
    resetMt();
    betaOn = false;
    mt.notConnected = true;
    assert.strictEqual((await call('/cw-ev', { method: 'PUT', body: { isActive: false } })).status, 200);
    mt.stored = { ...EVENT, isActive: false, inactiveReason: 'owner' };
    assert.strictEqual((await call('/cw-ev', { method: 'PUT', body: { isActive: true, resumeFrom: 'owner' } })).status, 403);
    assert.strictEqual((await call('/cw-ev/toggle', { method: 'POST' })).status, 403);
    assert.strictEqual(mt.asserted.length, 0);
    assert.strictEqual(state.updates.length, 1);
});

test('delete: an event item revokes its subscription first; a clock item does not', async () => {
    resetMt();
    await call('/cw-ev', { method: 'DELETE' });
    assert.deepStrictEqual(mt.revoked, ['cw-ev']);
    assert.deepStrictEqual(state.deleted, ['cw-ev']);
    resetMt();
    await call('/cw-clock', { method: 'DELETE' });
    assert.deepStrictEqual(mt.revoked, []);
});

test('mail-providers: the connected mail apps of the caller, not an item called "mail-providers"', async () => {
    const r = await call('/mail-providers');
    assert.strictEqual(r.status, 200);
    assert.deepStrictEqual(r.json, { providers: ['msgraph'] });
});

// ── The review queue (./coworkReviewRoutes.js) ─────────────────────

const review = (body, user = 'u1') => call('/cw-1/runs/run-1/review', { method: 'POST', body, user });

test('GET / and GET /:id carry how many runs wait for review, 0 when none', async () => {
    reset();
    state.schedules = [{ ...OWNED, id: 'cw-1' }, { ...OWNED, id: 'cw-2' }];
    state.openReviews = { 'cw-1': 2 };
    assert.deepStrictEqual((await call('')).json.schedules.map(s => s.openReviewCount), [2, 0]);
    assert.strictEqual((await call('/cw-1')).json.openReviewCount, 2);
});

test('a review is the owner\'s to handle: the use case gets the item, the run, who and what, after the ownership check', async () => {
    reset();
    assert.strictEqual((await review({ action: 'not_needed' }, 'someone-else')).status, 403);
    assert.strictEqual((await review({ action: 'not_needed' }, null)).status, 401);
    assert.deepStrictEqual(state.reviewCalls, []);
    const r = await review({ action: 'answer', answer: 'Make a draft anyway.' });
    assert.deepStrictEqual([r.status, r.json.followUpRunId], [200, 'f1']);
    const [a] = state.reviewCalls;
    assert.deepStrictEqual([a.schedule.id, a.runId, a.userId, a.action, a.answer], ['cw-1', 'run-1', 'u1', 'answer', 'Make a draft anyway.']);
});

test('the review body: a known action, an answer only as text within its limit, nothing else', async () => {
    reset();
    for (const body of [{}, { action: 'approve' }, { action: 'answer' }, { action: 'not_needed', extra: 1 }, { action: 'answer', answer: 'x'.repeat(4001) }, { action: 'answer', answer: 7 }]) {
        assert.strictEqual((await review(body)).status, 400, JSON.stringify(body));
    }
    assert.deepStrictEqual(state.reviewCalls, []);
});
