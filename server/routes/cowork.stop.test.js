/**
 * POST /api/cowork/:id/stop: the owner stops the run of an assignment that is on the go. Only the owner reaches it,
 * nothing is stopped when nothing runs, and a run
 * another server holds is asked to stop in the database.
 *
 * No module is mocked: the database is the recording one of testUtils/routeHarness.js (it answers the one schedule
 * row), the gates are the session-only ones, and the run registry is the real one (core/cowork/runDeadline.mts), so
 * the test starts a run deadline the way a runner does.
 *
 * Run: node --test routes/cowork.stop.test.js
 */

const test = require('node:test');
const assert = require('node:assert');
const h = require('../testUtils/routeHarness');

let row = { id: 'cw-1', user_id: 'u1', title: 'Weekly summary', prompt: 'P', is_active: true, last_status: 'running', run_count: 1 };
const { swaps } = h.sessionGated(['requireAuth']);
// After the gates: sessionGated records the database too, and the answer of the one schedule row goes on top.
/** The open runs of the item, as stop asks them. */
let open = /** @type {Array<{ id: string, automation_run_id: string | null, silent: boolean }>} */ ([]);
/** Its moment came, and no tick took it yet. */
let due = false;
const asked = /** @type {string[]} */ ([]);
h.recordDb((sql, params) => {
    asked.push(sql);
    if (sql.includes('SET stop_requested = TRUE')) return { rows: open };
    if (sql.includes('next_run_at <= NOW()') && sql.startsWith('SELECT id')) return { rows: due ? [{ id: row.id }] : [] };
    if (sql.includes('FROM cowork_runs WHERE $1::text')) return { rows: open.filter((r) => r.silent).map((r) => ({ ...r, schedule_id: row.id, trigger_kind: 'manual' })) };
    return sql.includes('FROM cowork_schedules WHERE id = $1') && params?.[0] === row.id ? { rows: [row] } : undefined;
});
const router = require('./cowork');
const api = h.serve('/api/cowork', router, { user: { id: 'u1' }, session: { isAuthenticated: true } });
const { startRunDeadline, RunStoppedError } = require('../core/cowork/runDeadline.mts');

test.after(() => { api.close(); swaps.restore(); });

const stop = (user = { id: 'u1' }) => api.call('POST', '/api/cowork/cw-1/stop', { user });

test('the owner stops the run on the go: its signal aborts as stopped', async () => {
    row = { ...row, last_status: 'running' };
    const run = startRunDeadline(60_000, { itemId: 'cw-1' });
    try {
        const r = await stop();
        assert.strictEqual(r.status, 200);
        assert.deepStrictEqual(r.body, { stopped: true, what: 'run' });
        assert.ok(run.signal.reason instanceof RunStoppedError);
    } finally {
        run.clear();
    }
});

test('someone else cannot stop it', async () => {
    row = { ...row, last_status: 'running' };
    const run = startRunDeadline(60_000, { itemId: 'cw-1' });
    try {
        const r = await stop({ id: 'u2' });
        assert.ok(r.status === 403 || r.status === 404, `status ${r.status}`);
        assert.strictEqual(run.signal.aborted, false);
    } finally {
        run.clear();
    }
});

test('nothing running: refused, nothing stopped', async () => {
    row = { ...row, last_status: 'success' };
    const r = await stop();
    assert.strictEqual(r.status, 409);
    assert.strictEqual(r.body.code, 'cowork_not_running');
});

test('a run on another server is stopped too: it is asked in the database, and its engine run is cancelled', async () => {
    row = { ...row, last_status: 'running' };
    open = [{ id: 'run-1', automation_run_id: 'auto-run-1', silent: false }];
    const r = await stop();
    assert.deepStrictEqual([r.status, r.body], [200, { stopped: true, what: 'run' }]);
    assert.ok(asked.some((sql) => sql.includes('SET stop_requested = TRUE')));
    open = [];
});

test('a run whose server is gone is closed: the item is free again', async () => {
    row = { ...row, last_status: 'running' };
    open = [{ id: 'run-1', automation_run_id: null, silent: true }];
    asked.length = 0;
    const r = await stop();
    assert.strictEqual(r.status, 200);
    assert.ok(asked.some((sql) => sql.includes('"kind":"interrupted"')));
    open = [];
});

test('a moment that came and is about to start is taken back', async () => {
    row = { ...row, last_status: 'success' };
    due = true;
    asked.length = 0;
    const r = await stop();
    due = false;
    assert.deepStrictEqual([r.status, r.body], [200, { stopped: true, what: 'run' }]);
    assert.ok(asked.some((sql) => sql.includes("inactive_reason = 'ended'")), 'its one moment is over');
});
