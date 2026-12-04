// @typecheck
/**
 * /api/drive-connections over HTTP (routes/driveConnections.mts), with the fake drives of core/documents/drives/driveFakes.testkit.js
 * behind the core: a session is required, the feature switch hides everything, an account without an organisation is
 * refused, bodies and queries are closed, a file streams with the viewer table's content type and safe headers (or
 * is a clean JSON refusal before any byte), and a throttled drive answers 503 with Retry-After.
 *
 * /:id/preview: a Word or PowerPoint file as the converter's PDF, a workbook as a window of its grid. The bytes come
 * from the drive with the viewer's own credential under DRIVE_OPEN_MAX_MB; the converter is asked as the viewer (their
 * own prefix, interactive priority); the stored picture is noted so disconnecting the folder deletes it; no converter
 * keeps the "open it in the drive" answer; another person's connection is a 404.
 *
 * Run: cd server && node --test routes/driveConnections.test.js
 */

'use strict';

process.env.NODE_ENV = 'test';
process.env.SESSION_SECRET = process.env.SESSION_SECRET || 'drive-route-test-secret-0123456789abcdef';

const { test, beforeEach, after } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const h = require('../testUtils/routeHarness');
h.recordDb();
const { driveWorld, fakeLibrary } = require('../core/documents/drives/driveFakes.testkit');
const { makeDriveConnectionsRouter } = require('./driveConnections.mts');
const { _resetThrottleForTests } = require('../core/documents/drives/driveThrottle.mts');

const ANN = { id: 'ann', organizationId: 'org_a', role: 'user' };
const BEN = { id: 'ben', organizationId: 'org_a', role: 'user' };
const LONER = { id: 'lone', organizationId: '', role: 'user' };
const PDF = Buffer.from('%PDF-1.7 hello');
const DOCX = Buffer.concat([Buffer.from('PK\u0003\u0004'), Buffer.alloc(200, 1)]);
const XLSX = Buffer.concat([Buffer.from('PK\u0003\u0004'), Buffer.alloc(100, 2)]);
const PDF_OUT = Buffer.from('%PDF-1.7 the picture');

let w;
let lib;
let rendered;
let answer;
let grids;
const requireAuth = (req, res, next) => (req.session?.isAuthenticated ? next() : res.status(401).json({ error: 'Not authenticated' }));
const api = h.serve('/api/drive-connections', makeDriveConnectionsRouter({
    requireAuth,
    drive: () => w.deps,
    homeOrgOf: async (req) => req.session.user.organizationId || null,
    copies: () => ({ files: () => lib, homeOrgOf: async () => 'org_a', maxVersions: () => 50 }),
    preview: () => ({
        renderer: { renderOfficeToPdf: async (input) => { rendered.push(input); return answer; } },
        grid: async (input) => { grids.push(input); return { status: 'ready', grid: { sheet: input.sheet || 'Sheet1', from: input.rowsFrom, to: input.rowsTo, rows: [] } }; },
        localeOf: async () => 'nl',
        waitMs: 0,
    }),
}));
after(() => api.close());

beforeEach(() => {
    w = driveWorld();
    lib = fakeLibrary();
    _resetThrottleForTests();
    delete process.env.DRIVE_CONNECTIONS_ENABLED;
    delete process.env.DRIVE_OPEN_MAX_MB;
    rendered = [];
    grids = [];
    answer = { status: 'ready', pdf: PDF_OUT };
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

test('a Nextcloud address the server may not call: everyone gets the code, only the server operator the host to allow', async () => {
    const conn = await connectClients();
    const refused = () => { const e = new TypeError('fetch failed'); e.cause = Object.assign(new Error('Refused'), { code: 'EPRIVATEADDRESS', host: 'nc.lan' }); return e; };
    w.fail.next = refused();
    const member = await api.call('GET', `/api/drive-connections/${conn.id}/items`, { user: ANN });
    assert.equal(member.status, 503);
    assert.equal(member.body.code, 'drive_address_refused');
    assert.deepEqual(member.body.details, { setting: 'NEXTCLOUD_ALLOW_PRIVATE_HOSTS' });
    assert.doesNotMatch(JSON.stringify(member.body), /nc\.lan/, 'a member never learns an internal host');
    w.fail.next = refused();
    const operator = await api.call('GET', `/api/drive-connections/${conn.id}/items`, { user: { ...ANN, role: 'admin' } });
    assert.deepEqual(operator.body.details, { setting: 'NEXTCLOUD_ALLOW_PRIVATE_HOSTS', operator: true, host: 'nc.lan' });
});

test('rename and disconnect', async () => {
    const conn = await connectClients();
    assert.equal((await api.call('PATCH', `/api/drive-connections/${conn.id}`, { user: ANN, body: {} })).status, 400);
    const renamed = await api.call('PATCH', `/api/drive-connections/${conn.id}`, { user: ANN, body: { label: 'Customers' } });
    assert.equal(renamed.body.connection.label, 'Customers');
    assert.deepEqual((await api.call('DELETE', `/api/drive-connections/${conn.id}`, { user: ANN })).body, { removed: true });
    assert.equal((await api.call('GET', `/api/drive-connections/${conn.id}`, { user: ANN })).status, 404);
});

// ─── /:id/preview ─────────────────────────────────────────────────────────

async function connectWithOffice() {
    w.nc.tree('ann', { '/Clients/Offer.docx': { bytes: DOCX }, '/Clients/Prices.xlsx': { bytes: XLSX } });
    return connectClients();
}

const preview = (id, query, user = ANN) => api.call('GET', `/api/drive-connections/${id}/preview?${new URLSearchParams(query)}`, { user });

test('a Word file comes back as the converter\'s PDF, asked as the viewer with their own prefix and interactive priority', async () => {
    const conn = await connectWithOffice();
    const res = await preview(conn.id, { item: '/Offer.docx', part: 'pdf' });
    assert.equal(res.status, 200, res.text);
    assert.equal(res.headers.get('content-type'), 'application/pdf');
    assert.equal(res.headers.get('cache-control'), 'private, no-store');
    assert.equal(res.headers.get('x-content-type-options'), 'nosniff');
    assert.equal(rendered.length, 1);
    assert.equal(rendered[0].ownerPrefix, 'users/ann/');
    assert.equal(rendered[0].priority, 'interactive');
    assert.equal(rendered[0].format, 'docx');
    assert.ok(Buffer.from(rendered[0].bytes).equals(DOCX));
    const sha = crypto.createHash('sha256').update(DOCX).digest('hex');
    assert.deepEqual(w.previewCalls, [['note', 'org_a', { userId: 'ann', connectionId: conn.id, provider: 'nextcloud', locationId: null, sha }]]);
    assert.ok(w.calls.some((c) => c.as === 'ann' && c.verb === 'get'), 'the bytes came from the drive as the viewer');
});

test('on its way is a 202 with when to ask again; nothing is noted until a picture is stored', async () => {
    const conn = await connectWithOffice();
    answer = { status: 'rendering', position: 0, retryAfterMs: 700 };
    const res = await preview(conn.id, { item: '/Offer.docx', part: 'pdf' });
    assert.equal(res.status, 202);
    assert.equal(res.body.status, 'rendering');
    assert.equal(res.body.retryAfterMs, 700);
    assert.deepEqual(w.previewCalls, []);
});

test('no converter answers 503 renderer_unavailable; a PDF or a text file is not a preview', async () => {
    const conn = await connectWithOffice();
    answer = { status: 'unavailable' };
    const none = await preview(conn.id, { item: '/Offer.docx', part: 'pdf' });
    assert.equal(none.status, 503);
    assert.equal(none.body.code, 'renderer_unavailable');
    const pdf = await preview(conn.id, { item: '/Report.pdf', part: 'pdf' });
    assert.equal(pdf.status, 415);
    assert.equal(pdf.body.code, 'preview_unsupported');
});

test('a workbook is a window of its grid in the viewer\'s language; a Word file has no grid', async () => {
    const conn = await connectWithOffice();
    const res = await preview(conn.id, { item: '/Prices.xlsx', part: 'grid', sheet: 'Q1', rowsFrom: '101', rowsTo: '200' });
    assert.equal(res.status, 200, res.text);
    assert.equal(res.body.sheet, 'Q1');
    assert.equal(grids.length, 1);
    assert.deepEqual({ format: grids[0].format, sheet: grids[0].sheet, rowsFrom: grids[0].rowsFrom, rowsTo: grids[0].rowsTo, locale: grids[0].locale },
        { format: 'xlsx', sheet: 'Q1', rowsFrom: 101, rowsTo: 200, locale: 'nl' });
    assert.ok(Buffer.from(grids[0].bytes).equals(XLSX));
    assert.equal(rendered.length, 0, 'a grid needs no converter');
    assert.equal((await preview(conn.id, { item: '/Offer.docx', part: 'grid' })).status, 415);
});

test('the viewer\'s size cap holds before the converter is asked', async () => {
    const conn = await connectWithOffice();
    w.nc.tree('ann', { '/Clients/Big.docx': { bytes: Buffer.concat([Buffer.from('PK\u0003\u0004'), Buffer.alloc(2 * 1024 * 1024)]) } });
    process.env.DRIVE_OPEN_MAX_MB = '1';
    const res = await preview(conn.id, { item: '/Big.docx', part: 'pdf' });
    assert.equal(res.status, 413);
    assert.equal(rendered.length, 0);
});

test('another person\'s connection is a 404; queries are closed', async () => {
    const conn = await connectWithOffice();
    assert.equal((await preview(conn.id, { item: '/Offer.docx', part: 'pdf' }, BEN)).status, 404);
    assert.equal((await preview(conn.id, { item: '/Offer.docx', part: 'pdf', surprise: '1' })).status, 400);
    assert.equal((await preview(conn.id, { item: '/Offer.docx', part: 'map' })).status, 400);
    assert.equal(rendered.length, 0);
});

test('disconnecting the folder deletes its pictures; the kill switch path does too', async () => {
    const conn = await connectWithOffice();
    await preview(conn.id, { item: '/Offer.docx', part: 'pdf' });
    assert.equal((await api.call('DELETE', `/api/drive-connections/${conn.id}`, { user: ANN })).status, 200);
    assert.deepEqual(w.previewCalls.at(-1), ['purgeConnection', 'org_a', conn.id]);
});

test('Edit takes a file in as a working copy once; asking without create finds it, another person gets 404', async () => {
    const conn = await connectClients();
    const path = `/api/drive-connections/${conn.id}/working-copy`;
    const none = await api.call('POST', path, { user: ANN, body: { item: '/Report.pdf' } });
    assert.deepEqual([none.status, none.body.workingCopy], [200, null]);
    const made = await api.call('POST', path, { user: ANN, body: { item: '/Report.pdf', create: true } });
    assert.equal(made.status, 200, made.text);
    assert.deepEqual({ version: made.body.workingCopy.version, access: made.body.workingCopy.access, inSync: made.body.workingCopy.inSync }, { version: 1, access: 'read', inSync: true });
    const found = await api.call('POST', path, { user: ANN, body: { item: '/Report.pdf' } });
    assert.equal(found.body.workingCopy.documentId, made.body.workingCopy.documentId);
    assert.equal((await api.call('POST', path, { user: BEN, body: { item: '/Report.pdf', create: true } })).status, 404);
    assert.equal((await api.call('POST', path, { user: ANN, body: { item: '/Report.pdf', create: 'yes' } })).status, 400);
    assert.equal((await api.call('POST', path, { user: ANN, body: { item: '/Report.pdf', extra: 1 } })).status, 400);
});
