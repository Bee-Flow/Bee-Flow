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
const samples = [];
let sampleImpl = async () => ({ messages: [] });
const agains = [];
let againImpl = async () => ({ rows: 3, counts: { total: 3, inserted: 3 }, entryId: null });
const nows = [];
let nowImpl = async () => ({ outcome: 'none', code: 'no_matching_file' });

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
            mailSample: async (...args) => { samples.push(['mail', ...args]); return sampleImpl(...args); },
            fileSample: async (...args) => { samples.push(['file', ...args]); return sampleImpl(...args); },
            importAgain: async (...args) => { agains.push(args); return againImpl(...args); },
            importNow: async (...args) => { nows.push(args); return nowImpl(...args); },
            waitMs: 200,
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

// ── The samples ("Test it", and the newest file) ────────────────────────────

test('the samples are the owner\'s: anyone else, an unknown app or connector get the 404 and nothing is read', async () => {
    for (const tail of ['mail-sample', 'file-sample']) {
        assert.equal((await post(`/${app.id}/data/connectors/${PLAIN.id}/${tail}`, 'someone-else')).status, 404);
        assert.equal((await post(`/app-nope/data/connectors/${PLAIN.id}/${tail}`, OWNER)).status, 404);
        assert.equal((await post(`/${app.id}/data/connectors/conn_nope00/${tail}`, OWNER)).status, 404);
    }
    assert.equal(samples.length, 0);
});

test('Test it: the owner gets the newest messages of the saved connector', async () => {
    sampleImpl = async () => ({ mailbox: 'team@example.test', messages: [{ subject: 'Order', attachments: [] }] });
    const r = await post(`/${app.id}/data/connectors/${PLAIN.id}/mail-sample`, OWNER);
    assert.equal(r.status, 200);
    assert.equal(r.body.messages[0].subject, 'Order');
    assert.deepEqual(samples.at(-1).slice(0, 3), ['mail', app, PLAIN]);
    assert.equal((await post(`/${app.id}/data/connectors/${PLAIN.id}/mail-sample`, OWNER, { folder: 'x' })).status, 400);
});

test('the file sample takes the settings being edited, before the import has a table', async () => {
    sampleImpl = async () => ({ file: { name: 'o.xlsx' }, proposal: { name: 'O', fields: [] } });
    const settings = { fileTypes: ['xlsx'], nameContains: 'order', sheet: 2, headerRow: 3, columns: { qty: 'Quantity' }, fields: [{ key: 'qty', type: 'number' }] };
    const r = await post(`/${app.id}/data/connectors/${PLAIN.id}/file-sample`, OWNER, settings);
    assert.equal(r.status, 200);
    assert.deepEqual(samples.at(-1)[3], settings);
    for (const bad of [{ fileTypes: ['exe'] }, { headerRow: 0 }, { sheet: '' }, { tableId: 'x' }, { fields: [{ key: 'a' }] }]) {
        assert.equal((await post(`/${app.id}/data/connectors/${PLAIN.id}/file-sample`, OWNER, bad)).status, 400, JSON.stringify(bad));
    }
});

test('a mailbox refusal reaches the owner as a sentence, a code and the folders that do exist', async () => {
    sampleImpl = async () => { throw Object.assign(new Error('There is no folder called "X" in this mailbox. Folders there: Inbox.'), { status: 404, code: 'folder_not_found', folder: 'X', folders: ['Inbox'], providerCode: null }); };
    const r = await post(`/${app.id}/data/connectors/${PLAIN.id}/mail-sample`, OWNER);
    assert.equal(r.status, 404);
    assert.deepEqual([r.body.code, r.body.folder, r.body.folders], ['folder_not_found', 'X', ['Inbox']]);
});

const againPath = (entry, connector = IMPORTING.id) => `/${app.id}/data/connectors/${connector}/import-log/${entry}/import-again`;

test('import again: someone other than the owner gets the 404 and nothing is imported', async () => {
    const r = await post(againPath('7'), 'someone-else');
    assert.equal(r.status, 404);
    assert.equal(agains.length, 0);
});

test('import again: the owner gets the outcome of a quick import, of the entry the path names', async () => {
    const r = await post(againPath('7'), OWNER);
    assert.deepEqual([r.status, r.body], [200, { ok: true, done: true, outcome: 'imported', rows: 3, counts: { total: 3, inserted: 3 } }]);
    assert.deepEqual(agains.at(-1).slice(2).map((a) => (typeof a === 'object' ? a.id : a)), [IMPORTING.id, '7']);
    againImpl = async () => ({ file: 'big.xlsx', code: 'table_full', message: 'The table is full.' });
    const skipped = await post(againPath('8'), OWNER);
    assert.deepEqual(skipped.body, { ok: true, done: true, outcome: 'skipped', code: 'table_full', message: 'The table is full.' });
});

test('import again: a long import answers 202 and goes on; a refusal is the answer', async () => {
    againImpl = () => new Promise((resolve) => setTimeout(() => resolve({ rows: 1, counts: {} }), 600));
    const slow = await post(againPath('9'), OWNER);
    assert.deepEqual([slow.status, slow.body], [202, { ok: true, done: false }]);
    againImpl = async () => { throw Object.assign(new Error('This file cannot be imported again.'), { status: 409, code: 'not_retryable' }); };
    const refused = await post(againPath('10'), OWNER);
    assert.deepEqual([refused.status, refused.body.code], [409, 'not_retryable']);
});

test('import again: a bad entry id, a body with keys, and a connector without an import are refused before anything runs', async () => {
    const before = agains.length;
    assert.equal((await post(againPath('abc'), OWNER)).status, 400);
    assert.equal((await post(againPath('7'), OWNER, { force: true })).status, 400);
    const plain = await post(againPath('7', PLAIN.id), OWNER);
    assert.deepEqual([plain.status, plain.body.code], [400, 'no_file_import']);
    assert.equal(agains.length, before);
});

// ── Import now (the newest matching file, also when its mail was synced before) ──

const nowPath = (connector = IMPORTING.id) => `/${app.id}/data/connectors/${connector}/import-now`;
const started = (file, done) => async () => ({ outcome: 'started', file, done });

test('import now: someone other than the owner, an unknown connector, a body with keys and a connector without an import run nothing', async () => {
    assert.equal((await post(nowPath(), 'someone-else')).status, 404);
    assert.equal((await post(nowPath('conn_nope00'), OWNER)).status, 404);
    assert.equal((await post(nowPath(), OWNER, { force: true })).status, 400);
    const plain = await post(nowPath(PLAIN.id), OWNER);
    assert.deepEqual([plain.status, plain.body.code], [400, 'no_file_import']);
    assert.equal(nows.length, 0);
});

test('import now: nothing to import is answered with its code, and the file when there is one', async () => {
    nowImpl = async () => ({ outcome: 'none', code: 'no_matching_file' });
    assert.deepEqual(await post(nowPath(), OWNER), { status: 200, body: { ok: true, done: true, outcome: 'none', code: 'no_matching_file' } });
    nowImpl = async () => ({ outcome: 'none', code: 'already_imported', file: 'list.csv' });
    assert.deepEqual(await post(nowPath(), OWNER), { status: 200, body: { ok: true, done: true, outcome: 'none', code: 'already_imported', file: 'list.csv' } });
    const [a, m, c] = nows.at(-1);
    assert.deepEqual([a, m, c.id], [app, model, IMPORTING.id]);
});

test('import now: a quick import answers its outcome with the file; a skipped file its reason', async () => {
    nowImpl = started('list.csv', Promise.resolve({ rows: 2, counts: { total: 2, inserted: 2 }, entryId: '5' }));
    assert.deepEqual(await post(nowPath(), OWNER), { status: 200, body: { ok: true, done: true, outcome: 'imported', rows: 2, counts: { total: 2, inserted: 2 }, file: 'list.csv' } });
    nowImpl = started('list.csv', Promise.resolve({ file: 'list.csv', code: 'malware', message: 'The file did not pass the malware scan.' }));
    assert.deepEqual((await post(nowPath(), OWNER)).body, { ok: true, done: true, outcome: 'skipped', code: 'malware', message: 'The file did not pass the malware scan.', file: 'list.csv' });
});

test('import now: a long import and an attempt already running answer 202 with the file; a mailbox refusal is the answer', async () => {
    nowImpl = started('big.xlsx', new Promise((resolve) => setTimeout(() => resolve({ rows: 1, counts: {} }), 600)));
    assert.deepEqual(await post(nowPath(), OWNER), { status: 202, body: { ok: true, done: false, file: 'big.xlsx' } });
    nowImpl = async () => ({ outcome: 'running', file: 'big.xlsx' });
    assert.deepEqual(await post(nowPath(), OWNER), { status: 202, body: { ok: true, done: false, file: 'big.xlsx' } });
    nowImpl = async () => { throw Object.assign(new Error('Connect gmail in Settings → Connections to use this mailbox.'), { status: 409, code: 'connection_required', provider: 'gmail' }); };
    const refused = await post(nowPath(), OWNER);
    assert.deepEqual([refused.status, refused.body.code], [409, 'connection_required']);
    nowImpl = async () => ({ outcome: 'started', file: 'list.csv', done: Promise.reject(Object.assign(new Error('Access to the mailbox was refused.'), { status: 403, code: 'mailbox_forbidden' })) });
    const stopped = await post(nowPath(), OWNER);
    assert.deepEqual([stopped.status, stopped.body.code], [403, 'mailbox_forbidden']);
});

test('the log a screen polls while a file imports is held to the job-status limiter, not to the sync limiter', () => {
    const limiters = require('../appStudio/rateLimits');
    const router = mailImportRouter({ deps: { getApp: async () => null, getModel: async () => null, preview: async () => ({}), importLog: async () => [] } });
    const handlersOf = (method, tail) => router.stack.find((l) => l.route && l.route.methods[method] && l.route.path.endsWith(tail)).route.stack.map((s) => s.handle);
    const log = handlersOf('get', '/import-log');
    assert.ok(log.includes(limiters.jobStatusLimiter), 'the log reads with the job-status budget');
    assert.ok(!log.includes(limiters.connectorSyncLimiter), 'a poll every few seconds would spend the sync budget within a minute');
    assert.ok(handlersOf('post', '/import-preview').includes(limiters.connectorSyncLimiter), 'the preview keeps the sync budget');
});
