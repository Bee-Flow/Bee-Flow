/**
 * POST /api/cowork/:id/stop: the owner stops the run of an assignment that is on the go. Only the owner reaches it,
 * nothing is stopped when nothing runs, and a run this process does not hold is refused with a sentence.
 *
 * The store and auth are mocked the same way as ./cowork.test.js; the run registry is the real one
 * (core/cowork/runDeadline.mts), so the test starts a run deadline the way a runner does.
 *
 * Run: node --test routes/cowork.stop.test.js
 */

const test = require('node:test');
const assert = require('node:assert');
const http = require('node:http');
const Module = require('module');

const item = { id: 'cw-1', userId: 'u1', title: 'Weekly summary', prompt: 'P', isActive: true, lastStatus: 'running', runCount: 1 };
let stored = { ...item };

const MOCKS = {
    '../stores/coworkStore': { async getSchedule(id) { return id === stored.id ? { ...stored } : null; } },
    '../auth/permissions': {
        requireAuth: (req, res, next) => (req.session?.user ? next() : res.status(401).json({ error: 'Unauthorized' })),
    },
};
const MOCK_IDS = {};
for (const [request, exportsObj] of Object.entries(MOCKS)) {
    const mockId = `mock:cowork-stop:${request}`;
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
const { startRunDeadline, RunStoppedError } = require('../core/cowork/runDeadline.mts');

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

async function stop(user = 'u1') {
    const res = await fetch(`${baseUrl}/cw-1/stop`, { method: 'POST', headers: { 'x-test-user': user } });
    return { status: res.status, json: await res.json().catch(() => null) };
}

test('the owner stops the run on the go: its signal aborts as stopped', async () => {
    stored = { ...item };
    const run = startRunDeadline(60_000, { itemId: 'cw-1' });
    try {
        const r = await stop();
        assert.strictEqual(r.status, 200);
        assert.deepStrictEqual(r.json, { stopped: true });
        assert.ok(run.signal.reason instanceof RunStoppedError);
    } finally {
        run.clear();
    }
});

test('someone else cannot stop it', async () => {
    stored = { ...item };
    const run = startRunDeadline(60_000, { itemId: 'cw-1' });
    try {
        const r = await stop('u2');
        assert.ok(r.status === 403 || r.status === 404, `status ${r.status}`);
        assert.strictEqual(run.signal.aborted, false);
    } finally {
        run.clear();
    }
});

test('nothing running: refused, nothing stopped', async () => {
    stored = { ...item, lastStatus: 'success' };
    const r = await stop();
    assert.strictEqual(r.status, 409);
    assert.strictEqual(r.json.code, 'cowork_not_running');
});

test('a run this process does not hold: refused with a sentence', async () => {
    stored = { ...item };
    const r = await stop();
    assert.strictEqual(r.status, 409);
    assert.strictEqual(r.json.code, 'cowork_not_stoppable');
});
