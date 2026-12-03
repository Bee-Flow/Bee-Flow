// @typecheck
/**
 * /api/drive-connections over HTTP (routes/driveConnections.mts), with the fake drives of core/documents/drives/driveFakes.testkit.js
 * behind the core: a session is required, the feature switch hides everything, an account without an organisation is
 * refused, bodies and queries are closed, a file streams with the viewer table's content type and safe headers (or
 * is a clean JSON refusal before any byte), and a throttled drive answers 503 with Retry-After.
 *
 * Run: cd server && node --test routes/driveConnections.test.js
 */

'use strict';

process.env.NODE_ENV = 'test';
process.env.SESSION_SECRET = process.env.SESSION_SECRET || 'drive-route-test-secret-0123456789abcdef';

const { test, beforeEach, after } = require('node:test');
const assert = require('node:assert/strict');
const h = require('../testUtils/routeHarness');
h.recordDb();
const { driveWorld } = require('../core/documents/drives/driveFakes.testkit');
const { makeDriveConnectionsRouter } = require('./driveConnections.mts');
const { _resetThrottleForTests } = require('../core/documents/drives/driveThrottle.mts');

const ANN = { id: 'ann', organizationId: 'org_a', role: 'user' };
const BEN = { id: 'ben', organizationId: 'org_a', role: 'user' };
const LONER = { id: 'lone', organizationId: '', role: 'user' };
const PDF = Buffer.from('%PDF-1.7 hello');

let w;
const requireAuth = (req, res, next) => (req.session?.isAuthenticated ? next() : res.status(401).json({ error: 'Not authenticated' }));
const api = h.serve('/api/drive-connections', makeDriveConnectionsRouter({
    requireAuth,
    drive: () => w.deps,
    homeOrgOf: async (req) => req.session.user.organizationId || null,
}));
after(() => api.close());

beforeEach(() => {
    w = driveWorld();
    _resetThrottleForTests();
    delete process.env.DRIVE_CONNECTIONS_ENABLED;
    w.nc.tree('ann', {
        '/Clients': { folder: true },
        '/Clients/Report.pdf': { bytes: PDF },
        '/Clients/fake.pdf': { bytes: Buffer.from('<html>') },
    });
    w.allow('nextcloud', { allowOwnFolders: true });
});

async function connectClients() {
    const res = await api.call('POST', '/api/drive-connections', { user: ANN, body: { provider: 'nextcloud', path: '/Clients' } });
    assert.equal(res.status, 201, res.text);
    return res.body.connection;
}

test('no session is a 401; with the feature switched off every route is a 404', async () => {
    assert.equal((await api.call('GET', '/api/drive-connections', { user: null })).status, 401);
    process.env.DRIVE_CONNECTIONS_ENABLED = 'off';
    assert.equal((await api.call('GET', '/api/drive-connections', { user: ANN })).status, 404);
    assert.equal((await api.call('POST', '/api/drive-connections', { user: ANN, body: { provider: 'nextcloud' } })).status, 404);
});

test('an account without an organisation is refused', async () => {
    const res = await api.call('GET', '/api/drive-connections', { user: LONER });
    assert.equal(res.status, 403);
    assert.equal(res.body.code, 'drive_no_organisation');
});

test('closed bodies and queries: an unknown key, SharePoint and a bad access are 400s', async () => {
    for (const body of [{ provider: 'nextcloud', path: '/Clients', surprise: 1 }, { provider: 'sharepoint' }, { provider: 'nextcloud', access: 'admin' }]) {
        assert.equal((await api.call('POST', '/api/drive-connections', { user: ANN, body })).status, 400, JSON.stringify(body));
    }
    assert.equal((await api.call('GET', '/api/drive-connections?x=1', { user: ANN })).status, 400);
    assert.equal(w.store.rows.size, 0);
});

test('connect, read back, list a level and open a file; another person gets 404 throughout', async () => {
    const conn = await connectClients();
    const again = await api.call('POST', '/api/drive-connections', { user: ANN, body: { provider: 'nextcloud', path: '/Clients' } });
    assert.equal(again.status, 200);
    assert.equal(again.body.alreadyConnected, true);
    const overview = await api.call('GET', '/api/drive-connections', { user: ANN });
    assert.equal(overview.body.connections.length, 1);
    assert.equal(overview.body.providers.nextcloud.allowOwnFolders, true);
    assert.equal((await api.call('GET', `/api/drive-connections/${conn.id}`, { user: ANN })).status, 200);
    const items = await api.call('GET', `/api/drive-connections/${conn.id}/items`, { user: ANN });
    assert.deepEqual(items.body.items.map((i) => i.ref).sort(), ['/Report.pdf', '/fake.pdf']);
    for (const [method, path] of [['GET', ''], ['DELETE', ''], ['GET', '/items'], ['GET', '/file?item=%2FReport.pdf']]) {
        assert.equal((await api.call(method, `/api/drive-connections/${conn.id}${path}`, { user: BEN })).status, 404, `${method} ${path}`);
    }
    assert.equal((await api.call('PATCH', `/api/drive-connections/${conn.id}`, { user: BEN, body: { label: 'x' } })).status, 404);
});

test('a traversal in a reference is a 400', async () => {
    const conn = await connectClients();
    const res = await api.call('GET', `/api/drive-connections/${conn.id}/items?parent=${encodeURIComponent('/../Elsewhere')}`, { user: ANN });
    assert.equal(res.status, 400);
});

test('a file streams inline with the table\'s type, nosniff and no caching; download=1 makes it an attachment', async () => {
    const conn = await connectClients();
    const res = await api.call('GET', `/api/drive-connections/${conn.id}/file?item=${encodeURIComponent('/Report.pdf')}`, { user: ANN });
    assert.equal(res.status, 200);
    assert.equal(res.text, PDF.toString());
    assert.equal(res.headers.get('content-type'), 'application/pdf');
    assert.equal(res.headers.get('x-content-type-options'), 'nosniff');
    assert.equal(res.headers.get('cache-control'), 'private, no-store');
    assert.ok(res.headers.get('content-disposition').startsWith('inline;'));
    const dl = await api.call('GET', `/api/drive-connections/${conn.id}/file?item=${encodeURIComponent('/Report.pdf')}&download=1`, { user: ANN });
    assert.ok(dl.headers.get('content-disposition').startsWith('attachment;'));
});

test('content that does not fit its extension is a clean 415 before any byte', async () => {
    const conn = await connectClients();
    const res = await api.call('GET', `/api/drive-connections/${conn.id}/file?item=${encodeURIComponent('/fake.pdf')}`, { user: ANN });
    assert.equal(res.status, 415);
    assert.equal(res.body.code, 'drive_content_mismatch');
    assert.ok(!res.text.includes('<html>'));
});

test('a throttled drive answers 503 with the Retry-After it asked for', async () => {
    const conn = await connectClients();
    w.fail.next = Object.assign(new Error('slow'), { code: 'spreadsheet_unavailable', retryAfterMs: 4000 });
    const res = await api.call('GET', `/api/drive-connections/${conn.id}/items`, { user: ANN });
    assert.equal(res.status, 503);
    assert.equal(res.headers.get('retry-after'), '4');
    assert.equal(res.body.code, 'drive_throttled');
    assert.deepEqual(res.body.details, { retryAfterSeconds: 4 }, 'the client reads the wait from the body too');
});

test('an account that must sign in again says so in the details, apart from one never connected', async () => {
    const conn = await connectClients();
    w.fail.next = Object.assign(new Error('expired'), { code: 'provider_not_connected', detail: 'needs_reauth' });
    const expired = await api.call('GET', `/api/drive-connections/${conn.id}/items`, { user: ANN });
    assert.equal(expired.status, 409);
    assert.equal(expired.body.code, 'drive_not_connected');
    assert.deepEqual(expired.body.details, { reason: 'needs_reauth' });
    w.fail.next = Object.assign(new Error('none'), { code: 'provider_not_connected' });
    const never = await api.call('GET', `/api/drive-connections/${conn.id}/items`, { user: ANN });
    assert.deepEqual(never.body.details, { reason: 'not_connected' });
});

test('rename and disconnect', async () => {
    const conn = await connectClients();
    assert.equal((await api.call('PATCH', `/api/drive-connections/${conn.id}`, { user: ANN, body: {} })).status, 400);
    const renamed = await api.call('PATCH', `/api/drive-connections/${conn.id}`, { user: ANN, body: { label: 'Customers' } });
    assert.equal(renamed.body.connection.label, 'Customers');
    assert.deepEqual((await api.call('DELETE', `/api/drive-connections/${conn.id}`, { user: ANN })).body, { removed: true });
    assert.equal((await api.call('GET', `/api/drive-connections/${conn.id}`, { user: ANN })).status, 404);
});
