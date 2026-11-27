/**
 * routes/ai/helpContact.js: the organisation's own help contact ("Questions?
 * Contact IT: …"), shown to members on the Help page of a self-hosted install.
 * Every member reads their own organisation's; only an admin of it sets it.
 *
 * Run: cd server && node --test routes/ai/helpContact.test.js
 */

'use strict';

process.env.NODE_ENV = 'test';

const test = require('node:test');
const assert = require('node:assert');

const stored = new Map();
const pass = (req, res, next) => next();
const MOCKS = {
    '../../stores/configStore': {
        getConfig: async (k) => stored.get(k) ?? null,
        setConfig: async (k, v) => { stored.set(k, v); },
    },
    '../../auth/permissions': {
        requireAuth: (req, res, next) => (req.session?.user ? next() : res.status(401).json({ error: 'Not authenticated' })),
        requirePrimaryOrgAdmin: () => (req, res, next) => {
            if (!req.session.user.orgAdmin) return res.status(403).json({ error: 'Organization admin access required' });
            req.primaryOrgId = req.session.user.orgId;
            return next();
        },
    },
    '../../auth/orgScope': { orgScope: async (req) => ({ orgId: req.session.user.orgId, homeOrgId: req.session.user.orgId }) },
};
const patched = [];
for (const [request, overrides] of Object.entries(MOCKS)) {
    const real = require(request);
    for (const [key, value] of Object.entries(overrides)) { patched.push([real, key, real[key]]); real[key] = value; }
}
test.after(() => { for (const [mod, key, orig] of patched.reverse()) mod[key] = orig; });
void pass;

const router = require('./helpContact');
const { terminalErrorHandler } = require('../../core/http/terminalErrorHandler');

function call({ method, body, user }) {
    return new Promise((resolve, reject) => {
        const req = {
            method, url: '/', originalUrl: '/', path: '/', body, query: {}, headers: {},
            session: user ? { user } : {}, get() { return undefined; },
        };
        const res = {
            statusCode: 200, headersSent: false,
            status(c) { this.statusCode = c; return this; },
            json(b) { this.body = b; this.headersSent = true; resolve(this); return this; },
            end() { this.headersSent = true; resolve(this); return this; },
        };
        router(req, res, (err) => {
            if (!err) return reject(new Error(`fell through: ${method}`));
            terminalErrorHandler(err, req, res, (e) => reject(e));
        });
    });
}

const MEMBER = { id: 'm1', orgId: 'org1' };
const ADMIN = { id: 'a1', orgId: 'org1', orgAdmin: true };

test.beforeEach(() => stored.clear());

test('a member reads none until an admin sets one', async () => {
    assert.deepStrictEqual((await call({ method: 'GET', user: MEMBER })).body, { contact: null });
});

test('an admin of the organisation sets it, and its members read it', async () => {
    const put = await call({ method: 'PUT', user: ADMIN, body: { contact: '  IT desk: it@example.org, ext. 200 ' } });
    assert.strictEqual(put.statusCode, 200);
    assert.deepStrictEqual(put.body, { contact: 'IT desk: it@example.org, ext. 200' });
    assert.deepStrictEqual((await call({ method: 'GET', user: MEMBER })).body, { contact: 'IT desk: it@example.org, ext. 200' });
    // Another organisation's members do not see it.
    assert.deepStrictEqual((await call({ method: 'GET', user: { id: 'x', orgId: 'org2' } })).body, { contact: null });
});

test('an empty text clears it', async () => {
    await call({ method: 'PUT', user: ADMIN, body: { contact: 'Call Sam' } });
    await call({ method: 'PUT', user: ADMIN, body: { contact: '' } });
    assert.deepStrictEqual((await call({ method: 'GET', user: MEMBER })).body, { contact: null });
});

test('a member cannot set it, and a long or odd body is refused', async () => {
    assert.strictEqual((await call({ method: 'PUT', user: MEMBER, body: { contact: 'x' } })).statusCode, 403);
    assert.strictEqual((await call({ method: 'PUT', user: ADMIN, body: { contact: 'x'.repeat(301) } })).statusCode, 400);
    assert.strictEqual((await call({ method: 'PUT', user: ADMIN, body: { contact: 'x', orgId: 'org2' } })).statusCode, 400);
    assert.strictEqual(stored.size, 0);
});

test('an anonymous caller gets 401', async () => {
    assert.strictEqual((await call({ method: 'GET' })).statusCode, 401);
});
