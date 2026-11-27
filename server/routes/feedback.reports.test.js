'use strict';
/**
 * "Report a problem" (routes/feedbackReports.js, on the /api/feedback router): a member reaches their own
 * administrators whatever the plan, the body is a closed shape, and the administrator's routes read their own
 * organisation. The gates and the report logic are handed in, so nothing is mocked through the module system.
 */
const assert = require('node:assert/strict');
const { test } = require('node:test');
const express = require('express');
const { mountProblemReports } = require('./feedbackReports');
const { terminalErrorHandler } = require('../core/http/terminalErrorHandler');

let memberOrgs = new Set(['org-1']);
const calls = [];
class SealUnavailableError extends Error {}
const router = express.Router();
mountProblemReports(router, {
    requireAuth: (req, res, next) => next(),
    // The organisation-admin gate of the /org routes: it names the organisation the caller administers.
    requireOwnOrgAdmin: (req, res, next) => { req.scopedOrgId = 'org-1'; next(); },
    resolveUserOrgIds: async () => memberOrgs,
    sealedText: { SealUnavailableError },
    problemReports: {
        serverReportDeps: () => ({}),
        submitReport: async (p) => { calls.push(['submit', p]); if (p.input.comment === 'no key') throw new SealUnavailableError('x'); return { id: 'r1' }; },
        listReports: async (orgId, status) => { calls.push(['list', orgId, status]); return { reports: [], timing: {} }; },
        reportConversation: async (orgId, id) => (id === 'r1' ? [{ role: 'user', content: 'Hi' }] : null),
        setReportStatus: async (orgId, id, status) => (id === 'r1' ? { status } : null),
    },
});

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

test('a member reports a problem to their own organisation', async () => {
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

test('a member without an organisation is told there is no administrator; no key is "not saved"', async () => {
    memberOrgs = new Set();
    const res = await dispatch({ method: 'POST', url: '/report', body: { comment: 'x' } });
    memberOrgs = new Set(['org-1']);
    assert.equal(res.statusCode, 400);
    assert.equal(res.body.code, 'NO_ORGANISATION');
    const noKey = await dispatch({ method: 'POST', url: '/report', body: { comment: 'no key' } });
    assert.equal(noKey.statusCode, 503);
    assert.equal(noKey.body.code, 'NOT_SAVED');
});

test('the administrator reads, opens and moves the reports of their organisation', async () => {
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
