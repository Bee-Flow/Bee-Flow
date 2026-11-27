'use strict';
/**
 * "Report a problem" (routes/feedback.js /report, /reports): a member reaches their own administrators on every
 * plan, the body is a closed shape, and the administrator's routes read their own organisation.
 */
const assert = require('node:assert/strict');
const { test } = require('node:test');

function stub(path, exports) {
    const filename = require.resolve(path);
    require.cache[filename] = { id: filename, filename, loaded: true, exports };
}

// The advanced-monitoring capability REFUSES: reporting must not depend on it.
stub('../core/entitlements/entitlements', { requireCapability: () => (req, res) => res.status(403).json({ error: 'capability required' }) });
stub('../stores/feedbackStore', { saveFeedback: async () => ({ id: 'x' }), getFeedback: async () => [], getFeedbackSummary: async () => ({}), feedbackRowId: () => 'x' });
stub('../stores/userStore', { getUser: async () => ({ orgRole: 'org_admin' }) });
stub('../db', { getAll: async () => [] });
let memberOrgs = new Set(['org-1']);
stub('../auth/permissions', {
    requireAuth: (req, res, next) => next(),
    requireSuperAdmin: (req, res, next) => next(),
    resolveUserOrgIds: async () => memberOrgs,
    isOrgAdminRole: () => true,
    resolveAdminOrgId: async () => 'org-1',
});
const calls = [];
stub('../core/feedback/problemReports.mts', {
    serverReportDeps: () => ({}),
    submitReport: async (p) => { calls.push(['submit', p]); return { id: 'r1' }; },
    listReports: async (orgId, status) => { calls.push(['list', orgId, status]); return { reports: [], timing: {} }; },
    reportConversation: async (orgId, id) => (id === 'r1' ? [{ role: 'user', content: 'Hi' }] : null),
    setReportStatus: async (orgId, id, status) => (id === 'r1' ? { status } : null),
});

const router = require('./feedback');
const { terminalErrorHandler } = require('../core/http/terminalErrorHandler');

function dispatch({ method, url, body }) {
    return new Promise((resolve, reject) => {
        const [pathname, search = ''] = url.split('?');
        const query = {};
        for (const [k, v] of new URLSearchParams(search)) query[k] = v;
        const req = { method, url, originalUrl: url, path: pathname, body, query, headers: {}, ip: '127.0.0.1',
            session: { user: { id: 'u1' } }, get() { return undefined; } };
        const res = {
            statusCode: 200, headersSent: false, headers: {},
            setHeader(k, v) { this.headers[k] = v; }, getHeader(k) { return this.headers[k]; }, set() { return this; },
            status(c) { this.statusCode = c; return this; },
            json(b) { this.body = b; this.headersSent = true; resolve(this); return this; },
            send(b) { this.body = b; this.headersSent = true; resolve(this); return this; },
            end() { this.headersSent = true; resolve(this); return this; },
        };
        router.handle(req, res, (err) => {
            if (err) terminalErrorHandler(err, req, res, () => reject(err));
            else resolve({ statusCode: 404 });
        });
    });
}

test('a member reports a problem to their own organisation, whatever the plan', async () => {
    calls.length = 0;
    const res = await dispatch({ method: 'POST', url: '/report', body: {
        comment: 'The answer never came', correlationIds: ['752dbaea-0d1f'], screen: '/app/chat',
        conversation: [{ role: 'user', content: 'Hello' }], timings: [{ stage: 'privacy_scan', ms: 800 }],
    } });
    assert.equal(res.statusCode, 201);
    assert.equal(calls[0][1].orgId, 'org-1');
    assert.equal(calls[0][1].userId, 'u1');
});

test('the report body is a closed shape: no description, a strange reference, or an extra field is refused', async () => {
    calls.length = 0;
    for (const body of [{}, { comment: '   ' }, { comment: 'x', correlationIds: ['<script>'] }, { comment: 'x', email: 'a@b.c' },
        { comment: 'x', conversation: [{ role: 'user', content: 'x', secret: 1 }] }]) {
        const res = await dispatch({ method: 'POST', url: '/report', body });
        assert.equal(res.statusCode, 400, JSON.stringify(body));
    }
    assert.deepEqual(calls, []);
});

test('a member without an organisation is told there is no administrator', async () => {
    memberOrgs = new Set();
    const res = await dispatch({ method: 'POST', url: '/report', body: { comment: 'x' } });
    memberOrgs = new Set(['org-1']);
    assert.equal(res.statusCode, 400);
    assert.equal(res.body.code, 'NO_ORGANISATION');
});

test('the administrator reads, opens and moves the reports of their organisation, whatever the plan', async () => {
    calls.length = 0;
    const list = await dispatch({ method: 'GET', url: '/reports?status=new' });
    assert.equal(list.statusCode, 200);
    assert.deepEqual(calls[0], ['list', 'org-1', 'new']);
    assert.equal((await dispatch({ method: 'GET', url: '/reports?status=open' })).statusCode, 400);
    assert.equal((await dispatch({ method: 'GET', url: '/reports/r1/conversation' })).statusCode, 200);
    assert.equal((await dispatch({ method: 'GET', url: '/reports/r2/conversation' })).statusCode, 404);
    assert.equal((await dispatch({ method: 'PATCH', url: '/reports/r1', body: { status: 'solved' } })).statusCode, 200);
    assert.equal((await dispatch({ method: 'PATCH', url: '/reports/r2', body: { status: 'solved' } })).statusCode, 404);
    assert.equal((await dispatch({ method: 'PATCH', url: '/reports/r1', body: { status: 'done' } })).statusCode, 400);
});
