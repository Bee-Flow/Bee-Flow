'use strict';
/**
 * The code libraries of an organisation over HTTP (./orgLibraries.mts): the organisation comes from
 * the session, reading is for whoever uses the Studio, changing is for whoever manages apps, a
 * release never changes, and another organisation's library is a 404.
 *
 * Run: cd server && node --require ./testUtils/registerFeatures.js --test routes/studioApps/orgLibraries.test.js
 */

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');

const h = require('../../testUtils/routeHarness');
const { pgliteCodeStore } = require('../../appStudio/code/code.testkit.mts');
const { makeLibrariesRouter } = require('./orgLibraries.mts');

const ORGS = { u_a: 'org_a', u_a2: 'org_a', u_b: 'org_b', u_none: null };
const MANAGERS = new Set(['u_a', 'u_b']);
const audits = [];
let kit;
let off = null;
let pinned = 0;

const gate = (name) => (req, _res, next) => (name === 'auth' ? (req.session?.user ? next() : next(Object.assign(new Error('Sign in'), { status: 401 })))
    : (MANAGERS.has(req.session.user.id) ? next() : next(Object.assign(new Error('Not allowed'), { status: 403 }))));
let dispatch;
before(async () => {
    kit = await pgliteCodeStore();
    const router = makeLibrariesRouter({
        requireAuth: gate('auth'), requireManageApps: gate('manage'), store: () => kit.libraries,
        orgOf: async (req) => ORGS[req.session.user.id] ?? null, refusal: async () => off, pinnedBy: async () => pinned,
        audit: async (e) => { audits.push(e); },
    });
    dispatch = h.dispatcher(router);
});
after(async () => { await kit.close(); });
const as = (id) => ({ user: { id } });
const call = (id, method, url, body) => dispatch({ method, url, body, session: as(id) });
const FILES = [{ path: 'index.ts', text: "export { vat } from './rates';\n" }, { path: 'rates.ts', text: 'export const vat = (n: number): number => n * 0.21;\n' }];
let libraryId;

test('a manager creates a library; the name is the organisation\'s own and taken once', async () => {
    const created = await call('u_a', 'POST', '/libraries', { name: 'finance', title: 'Finance' });
    assert.equal(created.statusCode, 201, JSON.stringify(created.body));
    libraryId = created.body.library.id;
    assert.equal((await call('u_a', 'POST', '/libraries', { name: 'finance' })).statusCode, 409);
    assert.equal((await call('u_b', 'POST', '/libraries', { name: 'finance' })).statusCode, 201, 'free in another organisation');
    for (const name of ['Finance', 'a', 'x_y', '../x']) assert.equal((await call('u_a', 'POST', '/libraries', { name })).statusCode, 400, name);
    assert.deepEqual(audits.at(-1), { orgId: 'org_b', actorId: 'u_b', name: 'finance', change: 'created' });
});

test('only people who manage apps change a library; any member of the organisation reads it', async () => {
    assert.equal((await call('u_a2', 'POST', '/libraries', { name: 'other' })).statusCode, 403);
    assert.equal((await call('u_a2', 'PUT', `/libraries/${libraryId}`, { files: FILES })).statusCode, 403);
    assert.equal((await call('u_a2', 'POST', `/libraries/${libraryId}/releases`, {})).statusCode, 403);
    assert.equal((await call('u_a2', 'DELETE', `/libraries/${libraryId}`)).statusCode, 403);
    const list = await call('u_a2', 'GET', '/libraries');
    assert.deepEqual(list.body.libraries.map((l) => l.name), ['finance']);
    assert.equal((await call('u_a2', 'GET', `/libraries/${libraryId}`)).statusCode, 200);
    assert.equal((await call('u_none', 'GET', '/libraries')).statusCode, 409, 'no organisation, no library');
});

test('the files are checked with the rules of the app\'s code, and released as they are', async () => {
    for (const files of [[{ path: '.env', text: 'hidden' }], [{ path: 'a.json', text: '{' }], [{ path: '../a.ts', text: 'x' }], [{ path: 'a.ts', text: 'x' }, { path: 'a.ts', text: 'y' }], [{ path: '__lib/a.ts', text: 'x' }]]) {
        assert.equal((await call('u_a', 'PUT', `/libraries/${libraryId}`, { files })).statusCode, 422, JSON.stringify(files));
    }
    const files = [...FILES, { path: 'settings.json', text: '{}' }, { path: 'surface.css', text: 'main { padding: 1rem }' }];
    const saved = await call('u_a', 'PUT', `/libraries/${libraryId}`, { title: 'Finance rules', files });
    assert.equal(saved.statusCode, 200, JSON.stringify(saved.body));
    assert.deepEqual(saved.body.library.files.map((f) => f.path), ['index.ts', 'rates.ts', 'settings.json', 'surface.css']);
    const released = await call('u_a', 'POST', `/libraries/${libraryId}/releases`, { note: 'first' });
    assert.equal(released.statusCode, 201);
    assert.equal(released.body.release.version, 1);
    assert.equal(released.body.release.files, undefined, 'the list of releases does not carry files');
    const hash = released.body.release.releaseHash;
    assert.equal((await call('u_a', 'POST', `/libraries/${libraryId}/releases`, {})).statusCode, 200, 'the same files release once');
    await call('u_a', 'PUT', `/libraries/${libraryId}`, { files: [{ path: 'index.ts', text: 'export const x = 1;\n' }] });
    const second = await call('u_a', 'POST', `/libraries/${libraryId}/releases`, {});
    assert.equal(second.body.release.version, 2);
    const one = await call('u_a2', 'GET', `/libraries/${libraryId}/releases/${hash.slice('sha256:'.length)}`);
    assert.deepEqual(one.body.release.files.map((f) => f.path), ['index.ts', 'rates.ts', 'settings.json', 'surface.css'], 'release 1 is as it was');
    assert.deepEqual((await call('u_a', 'GET', `/libraries/${libraryId}/releases`)).body.releases.map((r) => r.version), [2, 1]);
    assert.equal((await call('u_a', 'GET', `/libraries/${libraryId}/releases/${'f'.repeat(64)}`)).statusCode, 404);
    assert.equal((await call('u_a', 'GET', '/libraries/x/releases/not-a-hash')).statusCode, 400);
    assert.deepEqual(audits.filter((a) => a.change === 'released').map((a) => [a.name, a.version]), [['finance', 1], ['finance', 2]]);
    assert.ok(!JSON.stringify(audits).includes('export const'), 'the audit never holds a file');
});

test('a library and its releases of another organisation are a 404 on every route', async () => {
    const hash = (await call('u_a', 'GET', `/libraries/${libraryId}/releases`)).body.releases[0].releaseHash.slice('sha256:'.length);
    for (const [method, url, body] of [
        ['GET', `/libraries/${libraryId}`], ['PUT', `/libraries/${libraryId}`, { files: FILES }], ['DELETE', `/libraries/${libraryId}`],
        ['GET', `/libraries/${libraryId}/releases`], ['POST', `/libraries/${libraryId}/releases`, {}], ['GET', `/libraries/${libraryId}/releases/${hash}`],
    ]) {
        assert.equal((await call('u_b', method, url, body)).statusCode, 404, `${method} ${url}`);
    }
    assert.deepEqual((await call('u_b', 'GET', '/libraries')).body.libraries.map((l) => l.id).includes(libraryId), false);
    assert.equal((await call('u_a', 'GET', `/libraries/${libraryId}`)).statusCode, 200, 'and nothing changed for the owner organisation');
});

test('a library an app still pins is not removed; an empty one is not released', async () => {
    pinned = 2;
    const refused = await call('u_a', 'DELETE', `/libraries/${libraryId}`);
    assert.equal(refused.statusCode, 409);
    assert.equal(refused.body.code, 'library_in_use');
    pinned = 0;
    const empty = (await call('u_a', 'POST', '/libraries', { name: 'empty' })).body.library.id;
    assert.equal((await call('u_a', 'POST', `/libraries/${empty}/releases`, {})).statusCode, 422);
    assert.equal((await call('u_a', 'DELETE', `/libraries/${empty}`, {})).statusCode, 200);
    assert.equal(audits.at(-1).change, 'removed');
});

test('while code components are off for the organisation, a change says so and reading still works', async () => {
    off = 'Code components are off.';
    assert.equal((await call('u_a', 'GET', '/libraries')).statusCode, 200);
    for (const [method, url, body] of [['POST', '/libraries', { name: 'late' }], ['PUT', `/libraries/${libraryId}`, { files: FILES }], ['POST', `/libraries/${libraryId}/releases`, {}], ['DELETE', `/libraries/${libraryId}`]]) {
        const res = await call('u_a', method, url, body);
        assert.equal(res.statusCode, 409);
        assert.equal(res.body.code, 'code_off');
    }
    off = null;
});

test('limits are env values: the number of libraries and the size of one, 0 = unlimited', async () => {
    process.env.STUDIO_APP_CODE_LIBRARIES_PER_ORG = '1';
    try {
        const over = await call('u_a', 'POST', '/libraries', { name: 'third' });
        assert.equal(over.statusCode, 409);
        assert.match(over.body.error || over.body.message || JSON.stringify(over.body), /STUDIO_APP_CODE_LIBRARIES_PER_ORG/);
        process.env.STUDIO_APP_CODE_LIBRARIES_PER_ORG = '0';
        assert.equal((await call('u_a', 'POST', '/libraries', { name: 'third' })).statusCode, 201);
    } finally { delete process.env.STUDIO_APP_CODE_LIBRARIES_PER_ORG; }
    process.env.STUDIO_APP_CODE_LIBRARY_BYTES = '20';
    try {
        const big = await call('u_a', 'PUT', `/libraries/${libraryId}`, { files: FILES });
        assert.equal(big.statusCode, 422);
        process.env.STUDIO_APP_CODE_LIBRARY_BYTES = '0';
        assert.equal((await call('u_a', 'PUT', `/libraries/${libraryId}`, { files: FILES })).statusCode, 200);
    } finally { delete process.env.STUDIO_APP_CODE_LIBRARY_BYTES; }
});
