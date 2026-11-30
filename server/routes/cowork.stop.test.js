/**
 * POST /api/cowork/:id/stop: the owner stops the run of an assignment that is on the go. Only the owner reaches it,
 * nothing is stopped when nothing runs, and a run this process does not hold is refused with a sentence.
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
h.recordDb((sql, params) => (sql.includes('FROM cowork_schedules WHERE id = $1') && params?.[0] === row.id ? { rows: [row] } : undefined));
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
        assert.deepStrictEqual(r.body, { stopped: true });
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

test('a run this process does not hold: refused with a sentence', async () => {
    row = { ...row, last_status: 'running' };
    const r = await stop();
    assert.strictEqual(r.status, 409);
    assert.strictEqual(r.body.code, 'cowork_not_stoppable');
});
