// @typecheck
/**
 * GET /api/drive-connections/:id/preview (routes/driveConnections.mts, core/documents/drives/drivePreview.mts): a Word
 * or PowerPoint file of a connected folder as the converter's PDF, a workbook as a window of its grid. The bytes come
 * from the drive with the viewer's own credential under DRIVE_OPEN_MAX_MB; the converter is asked as the viewer
 * (their own prefix, interactive priority); the stored picture is noted so disconnecting the folder deletes it; no
 * converter keeps the "open it in the drive" answer; another person's connection is a 404.
 *
 * Run: cd server && node --test routes/driveConnections.preview.test.js
 */

'use strict';

process.env.NODE_ENV = 'test';
process.env.SESSION_SECRET = process.env.SESSION_SECRET || 'drive-preview-route-test-secret-0123456789abcdef';

const { test, beforeEach, after } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const h = require('../testUtils/routeHarness');
h.recordDb();
const { driveWorld } = require('../core/documents/drives/driveFakes.testkit');
const { makeDriveConnectionsRouter } = require('./driveConnections.mts');
const { _resetThrottleForTests } = require('../core/documents/drives/driveThrottle.mts');

const ANN = { id: 'ann', organizationId: 'org_a', role: 'user' };
const BEN = { id: 'ben', organizationId: 'org_a', role: 'user' };
const DOCX = Buffer.concat([Buffer.from('PK\u0003\u0004'), Buffer.alloc(200, 1)]);
const XLSX = Buffer.concat([Buffer.from('PK\u0003\u0004'), Buffer.alloc(100, 2)]);
const PDF_OUT = Buffer.from('%PDF-1.7 the picture');

let w;
let rendered;
let answer;
let grids;
const requireAuth = (req, res, next) => (req.session?.isAuthenticated ? next() : res.status(401).json({ error: 'Not authenticated' }));
const api = h.serve('/api/drive-connections', makeDriveConnectionsRouter({
    requireAuth,
    drive: () => w.deps,
    homeOrgOf: async (req) => req.session.user.organizationId || null,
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
    _resetThrottleForTests();
    rendered = [];
    grids = [];
    answer = { status: 'ready', pdf: PDF_OUT };
    delete process.env.DRIVE_OPEN_MAX_MB;
    w.nc.tree('ann', {
        '/Clients': { folder: true },
        '/Clients/Offer.docx': { bytes: DOCX },
        '/Clients/Prices.xlsx': { bytes: XLSX },
        '/Clients/Report.pdf': { bytes: Buffer.from('%PDF-1.7 x') },
    });
    w.allow('nextcloud', { allowOwnFolders: true });
});

async function connectClients() {
    const res = await api.call('POST', '/api/drive-connections', { user: ANN, body: { provider: 'nextcloud', path: '/Clients' } });
    assert.equal(res.status, 201, res.text);
    return res.body.connection;
}

const preview = (id, query, user = ANN) => api.call('GET', `/api/drive-connections/${id}/preview?${new URLSearchParams(query)}`, { user });

test('a Word file comes back as the converter\'s PDF, asked as the viewer with their own prefix and interactive priority', async () => {
    const conn = await connectClients();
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
    const conn = await connectClients();
    answer = { status: 'rendering', position: 0, retryAfterMs: 700 };
    const res = await preview(conn.id, { item: '/Offer.docx', part: 'pdf' });
    assert.equal(res.status, 202);
    assert.equal(res.body.status, 'rendering');
    assert.equal(res.body.retryAfterMs, 700);
    assert.deepEqual(w.previewCalls, []);
});

test('no converter answers 503 renderer_unavailable; a PDF or a text file is not a preview', async () => {
    const conn = await connectClients();
    answer = { status: 'unavailable' };
    const none = await preview(conn.id, { item: '/Offer.docx', part: 'pdf' });
    assert.equal(none.status, 503);
    assert.equal(none.body.code, 'renderer_unavailable');
    const pdf = await preview(conn.id, { item: '/Report.pdf', part: 'pdf' });
    assert.equal(pdf.status, 415);
    assert.equal(pdf.body.code, 'preview_unsupported');
});

test('a workbook is a window of its grid in the viewer\'s language; a Word file has no grid', async () => {
    const conn = await connectClients();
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
    const conn = await connectClients();
    w.nc.tree('ann', { '/Clients/Big.docx': { bytes: Buffer.concat([Buffer.from('PK\u0003\u0004'), Buffer.alloc(2 * 1024 * 1024)]) } });
    process.env.DRIVE_OPEN_MAX_MB = '1';
    const res = await preview(conn.id, { item: '/Big.docx', part: 'pdf' });
    assert.equal(res.status, 413);
    assert.equal(rendered.length, 0);
});

test('another person\'s connection is a 404; queries are closed', async () => {
    const conn = await connectClients();
    assert.equal((await preview(conn.id, { item: '/Offer.docx', part: 'pdf' }, BEN)).status, 404);
    assert.equal((await preview(conn.id, { item: '/Offer.docx', part: 'pdf', surprise: '1' })).status, 400);
    assert.equal((await preview(conn.id, { item: '/Offer.docx', part: 'map' })).status, 400);
    assert.equal(rendered.length, 0);
});

test('disconnecting the folder deletes its pictures; the kill switch path does too', async () => {
    const conn = await connectClients();
    await preview(conn.id, { item: '/Offer.docx', part: 'pdf' });
    assert.equal((await api.call('DELETE', `/api/drive-connections/${conn.id}`, { user: ANN })).status, 200);
    assert.deepEqual(w.previewCalls.at(-1), ['purgeConnection', 'org_a', conn.id]);
});
