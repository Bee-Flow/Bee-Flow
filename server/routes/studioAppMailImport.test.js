'use strict';

/**
 * The file import's dry run route (routes/studioAppMailImport.mts): owner only with the uniform
 * 404, a mailbox that imports files only, a closed body, and the preview's answer passed on.
 * The reads and the preview are injected; the gates (sign-in, manage_apps, the limiter) are the
 * route contract's and the tenant matrix's to prove, so they are left out here.
 *
 * Run: cd server && node --test routes/studioAppMailImport.test.js
 */

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const express = require('express');

const { mailImportRouter } = require('./studioAppMailImport.mts');

const OWNER = 'owner-1';
const app = { id: 'app-1', userId: OWNER, organizationId: 'org-1' };
const IMPORTING = { id: 'conn_mail01', kind: 'mailbox', fileImport: { tableId: 'tbl_orders' } };
const PLAIN = { id: 'conn_mail02', kind: 'mailbox' };
const model = { tables: [{ id: 'tbl_orders', key: 'orders' }], connectors: [IMPORTING, PLAIN] };

let server;
let base;
const previews = [];
const logReads = [];
let previewImpl = async () => ({ wouldImport: 0, files: [] });

before(async () => {
    const web = express();
    web.use((req, _res, next) => { req.session = { user: { id: String(req.headers['x-user'] || '') } }; next(); });
    web.use('/api/studio-apps', mailImportRouter({
        gates: [],
        deps: {
            getApp: async (id) => (id === app.id ? app : null),
            getModel: async () => model,
            preview: async (...args) => { previews.push(args); return previewImpl(...args); },
            importLog: async (...args) => { logReads.push(args); return [{ id: '1', file: 'o.xlsx', outcome: 'imported', rows: 2, code: null, message: null, at: null }]; },
        },
    }));
    web.use(require('../core/http/terminalErrorHandler').terminalErrorHandler);
    server = http.createServer(web);
    await new Promise((r) => server.listen(0, '127.0.0.1', r));
    base = `http://127.0.0.1:${server.address().port}/api/studio-apps`;
});

after(() => new Promise((r) => server.close(r)));

/** @param {string} path @param {string} user @param {unknown} [body] */
async function post(path, user, body = {}) {
    const res = await fetch(`${base}${path}`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-user': user }, body: JSON.stringify(body) });
    return { status: res.status, body: await res.json() };
}

test('someone other than the owner gets the 404 of an app that does not exist, and nothing is read', async () => {
    const r = await post(`/${app.id}/data/connectors/${IMPORTING.id}/import-preview`, 'someone-else');
    assert.equal(r.status, 404);
    assert.equal(previews.length, 0);
    assert.equal((await post(`/app-nope/data/connectors/${IMPORTING.id}/import-preview`, OWNER)).status, 404);
});

test('a connector that does not import files, an unknown one, and a body with keys are refused', async () => {
    const plain = await post(`/${app.id}/data/connectors/${PLAIN.id}/import-preview`, OWNER);
    assert.deepEqual([plain.status, plain.body.code], [400, 'no_file_import']);
    assert.equal((await post(`/${app.id}/data/connectors/conn_nope00/import-preview`, OWNER)).status, 404);
    assert.equal((await post(`/${app.id}/data/connectors/${IMPORTING.id}/import-preview`, OWNER, { tableId: 'x' })).status, 400);
    assert.equal(previews.length, 0);
});

test('the owner gets the preview of the saved connector', async () => {
    previewImpl = async () => ({ mailbox: 'orders@example.test', wouldImport: 1, files: [{ file: 'o.xlsx', rows: [{ article: 'A' }] }] });
    const r = await post(`/${app.id}/data/connectors/${IMPORTING.id}/import-preview`, OWNER);
    assert.equal(r.status, 200);
    assert.deepEqual(r.body, { ok: true, mailbox: 'orders@example.test', wouldImport: 1, files: [{ file: 'o.xlsx', rows: [{ article: 'A' }] }] });
    const [a, m, c] = previews.at(-1);
    assert.deepEqual(a, app);
    assert.equal(m, model);
    assert.equal(c, IMPORTING);
});

test('a mailbox refusal is answered with its status and code; anything else is a plain 500', async () => {
    previewImpl = async () => { throw Object.assign(new Error('Connect outlook in Settings → Connections to use this mailbox.'), { status: 409, code: 'connection_required', provider: 'outlook' }); };
    const refused = await post(`/${app.id}/data/connectors/${IMPORTING.id}/import-preview`, OWNER);
    assert.deepEqual([refused.status, refused.body.code, refused.body.provider], [409, 'connection_required', 'outlook']);
    previewImpl = async () => { throw new Error('db down: SELECT secret'); };
    const crashed = await post(`/${app.id}/data/connectors/${IMPORTING.id}/import-preview`, OWNER);
    assert.equal(crashed.status, 500);
    assert.doesNotMatch(JSON.stringify(crashed.body), /secret/);
});

/** @param {string} path @param {string} user */
async function get(path, user) {
    const res = await fetch(`${base}${path}`, { headers: { 'x-user': user } });
    return { status: res.status, body: await res.json() };
}

test('the import log is the owner\'s: anyone else, an unknown app or connector get the 404', async () => {
    const before = logReads.length;
    assert.equal((await get(`/${app.id}/data/connectors/${IMPORTING.id}/import-log`, 'someone-else')).status, 404);
    assert.equal((await get(`/app-nope/data/connectors/${IMPORTING.id}/import-log`, OWNER)).status, 404);
    assert.equal((await get(`/${app.id}/data/connectors/conn_nope00/import-log`, OWNER)).status, 404);
    assert.equal(logReads.length, before);
});

test('the owner reads the newest entries, with a default and a limit of their own', async () => {
    const r = await get(`/${app.id}/data/connectors/${PLAIN.id}/import-log`, OWNER);
    assert.equal(r.status, 200);
    assert.equal(r.body.entries[0].file, 'o.xlsx');
    assert.deepEqual(logReads.at(-1), [app.id, PLAIN.id, 50]);
    await get(`/${app.id}/data/connectors/${IMPORTING.id}/import-log?limit=200`, OWNER);
    assert.equal(logReads.at(-1)[2], 200);
    await get(`/${app.id}/data/connectors/${IMPORTING.id}/import-log?limit=5`, OWNER);
    assert.equal(logReads.at(-1)[2], 5);
});

test('a limit outside 1 to 200, and a key the log does not take, are refused', async () => {
    const before = logReads.length;
    for (const bad of ['abc', '0', '201', '1.5']) assert.equal((await get(`/${app.id}/data/connectors/${IMPORTING.id}/import-log?limit=${bad}`, OWNER)).status, 400, bad);
    assert.equal((await get(`/${app.id}/data/connectors/${IMPORTING.id}/import-log?offset=1`, OWNER)).status, 400);
    assert.equal(logReads.length, before);
});
