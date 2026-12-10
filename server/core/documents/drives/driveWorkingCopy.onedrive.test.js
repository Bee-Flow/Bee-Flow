/**
 * "Edit" on an Excel file of a connected OneDrive folder through the REAL OneDrive provider layer
 * (spreadsheetFile/providers/oneDrive.js), against a recording fake of Graph and of the guarded content fetch: the
 * file the drive layer reads (driveOpen.mts) is the one Graph's download link points at, a personal account's link on
 * my.microsoftpersonalcontent.com is taken in as the working copy, and a download that fails says why: OneDrive that
 * is down is "could not be reached", an answer Bee Flow refuses is not. The grid preview of the same file reads it
 * without the document converter.
 *
 * Run: cd server && node --require ./testUtils/registerFeatures.js --test core/documents/drives/driveWorkingCopy.onedrive.test.js
 */

'use strict';

process.env.NODE_ENV = 'test';
process.env.SESSION_SECRET = process.env.SESSION_SECRET || 'drive-copy-test-secret-0123456789abcdef';

const { test, beforeEach, after } = require('node:test');
const assert = require('node:assert/strict');
const { driveWorld, fakeLibrary } = require('./driveFakes.testkit');
const c = require('./driveConnect.mts');
const wc = require('./driveWorkingCopy.mts');
const { driveGridPreview } = require('./drivePreview.mts');
const { _resetThrottleForTests } = require('./driveThrottle.mts');
const { _resetInsideMemoForTests } = require('./driveAccess.mts');

const ANN = { userId: 'ann', orgId: 'org_a' };
/** A personal account's drive, its "Documenten" folder and a workbook in it, in the id shapes Graph hands out. */
const DRIVE = 'a1b2c3d4e5f60718';
const FOLDER = 'A1B2C3D4E5F60718!s5b0d5ed0c4a54b3e9f0ad8a1b6f6d0c1';
const FILE = 'A1B2C3D4E5F60718!s9e3c1f7a2b8d4e6f8a0b1c2d3e4f5a6b';
const XLSX = Buffer.concat([Buffer.from([0x50, 0x4b, 0x03, 0x04]), Buffer.alloc(9000, 0x20)]);
const PERSONAL_LINK = `https://my.microsoftpersonalcontent.com/personal/${DRIVE}/_layouts/15/download.aspx?UniqueId=9e3c1f7a&Translate=false&tempauth=t&ApiVersion=2.0`;

const ITEMS = {
    [FOLDER]: { name: 'Documenten', folder: { childCount: 1 }, parentReference: { driveId: DRIVE, id: `${DRIVE.toUpperCase()}!sroot`, path: '/drive/root:' } },
    [FILE]: { name: 'Aanschaf.xlsx', size: XLSX.length, file: { mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }, parentReference: { driveId: DRIVE, id: FOLDER, path: '/drive/root:/Documenten' } },
};

/** What the next download gets: the link Graph hands out (null: none) and what the content host answers. */
const world = { link: PERSONAL_LINK, content: () => new Response(XLSX) };
const contentCalls = [];

const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

require('../../integrations/integrationClients').registerIntegrationClients({
    msGraph: () => ({
        GRAPH_BASE: 'https://graph.microsoft.com/v1.0',
        graphRequest: async (path) => {
            if (path === '/me/drive?$select=id') return json({ id: DRIVE });
            if (path === `/drives/${DRIVE}/items/${encodeURIComponent(FILE)}/content`) return new Response(null, { status: 302 });
            const m = /^\/drives\/([^/?]+)\/items\/([^/?]+)\?\$select=/.exec(path);
            const id = m ? decodeURIComponent(m[2]) : '';
            if (!m || decodeURIComponent(m[1]) !== DRIVE || !ITEMS[id]) return json({ error: { code: 'itemNotFound', message: 'Item not found' } }, 404);
            const body = { id, eTag: `"{${id}},1"`, cTag: `"c:{${id}},1"`, lastModifiedDateTime: '2026-12-07T08:00:00Z', webUrl: `https://onedrive.live.com/?id=${id}`, ...ITEMS[id] };
            if (id === FILE && world.link) body['@microsoft.graph.downloadUrl'] = world.link;
            return json(body);
        },
    }),
});
const oneDrive = require('../../dataEngine/sources/spreadsheetFile/providers/oneDrive');
const ssrfGuard = require('../../../utils/ssrfGuard');
const realSafeFetch = ssrfGuard.safeFetch;
ssrfGuard.safeFetch = async (url, options) => { contentCalls.push({ url, options }); return world.content(url); };
after(() => { ssrfGuard.safeFetch = realSafeFetch; });

let w;
let lib;
let deps;
let conn;
beforeEach(async () => {
    Object.assign(world, { link: PERSONAL_LINK, content: () => new Response(XLSX) });
    contentCalls.length = 0;
    _resetThrottleForTests();
    _resetInsideMemoForTests();
    w = driveWorld();
    // The viewer's own OneDrive client, the way the linker gate builds it (all-files mode).
    w.deps.resolveApi = async () => ({ api: oneDrive.forLinker({ accessToken: 'ann-token' }, { accept: 'all' }), cred: null });
    lib = fakeLibrary();
    deps = { drive: w.deps, files: () => lib, homeOrgOf: async () => 'org_a', maxVersions: () => 50 };
    w.allow('onedrive', { allowOwnFolders: true, ownAccess: 'read_write' });
    conn = (await c.connect(w.deps, ANN, { provider: 'onedrive', driveId: DRIVE, itemId: FOLDER, access: 'read_write' })).connection;
});

const edit = () => wc.workingCopy(deps, ANN, conn.id, { item: FILE, create: true });

test('Edit takes a personal account\'s workbook in as version 1, read from its download link without the bearer', async () => {
    const made = await edit();
    assert.deepEqual({ version: made.version, access: made.access, inSync: made.inSync }, { version: 1, access: 'read_write', inSync: true });
    assert.ok(lib.docs.get(made.documentId).versions[0].bytes.equals(XLSX));
    assert.deepEqual(contentCalls.map((x) => x.url), [PERSONAL_LINK]);
    assert.equal(contentCalls[0].options.headers, undefined, 'the content host never sees the token');
});

test('a download link Bee Flow refuses to call, or none at all, is not "could not be reached"', async () => {
    for (const link of ['https://downloads.example.net/x.xlsx', null]) {
        world.link = link;
        await assert.rejects(edit, (e) => e.status === 502 && e.code === 'drive_unexpected_answer', String(link));
    }
    assert.equal(contentCalls.length, 0, 'the refused host is never asked');
    assert.equal(lib.docs.size, 0);
});

test('OneDrive that is down, or a connection that drops, is "could not be reached"', async () => {
    world.content = () => new Response('busy', { status: 503 });
    await assert.rejects(edit, (e) => e.status === 503 && e.code === 'drive_unavailable');
    world.content = () => { throw Object.assign(new TypeError('fetch failed'), { cause: Object.assign(new Error('reset'), { code: 'ECONNRESET' }) }); };
    await assert.rejects(edit, (e) => e.status === 503 && e.code === 'drive_unavailable');
});

test('the grid preview of the same workbook reads it without the document converter', async () => {
    const preview = {
        renderer: { renderOfficeToPdf: async () => assert.fail('a workbook is never sent to the converter') },
        grid: async (input) => ({ status: 'ready', grid: { format: input.format, bytes: input.bytes.length } }),
        waitMs: 0,
    };
    const answer = await driveGridPreview(w.deps, preview, ANN, conn.id, { item: FILE, sheet: null, rowsFrom: 1, rowsTo: 100, locale: 'nl' });
    assert.deepEqual(answer, { status: 'ready', grid: { format: 'xlsx', bytes: XLSX.length } });
});
