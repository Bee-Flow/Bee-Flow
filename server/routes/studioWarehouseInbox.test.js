'use strict';

/**
 * The address of a pushed source over HTTP (routes/studioWarehouseInbox.mts), behind the body
 * parsers the server mounts (boot/httpMiddleware.js): the bearer secret is the credential, every
 * refusal that could tell a caller something is the same 404, and the body has its own limit.
 *
 * Run: cd server && node --require ./testUtils/registerFeatures.js --test routes/studioWarehouseInbox.test.js
 */

const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const express = require('express');

process.env.NODE_ENV = 'test';

const { applyBodyParsers } = require('../boot/httpMiddleware');
const { terminalErrorHandler } = require('../core/http/terminalErrorHandler');
const { makeStudioWarehouseInboxRouter } = require('./studioWarehouseInbox.mts');
const { issueInbox } = require('../appStudio/warehouse/inbox.mts');
const { inboxDeps } = require('../appStudio/warehouse/inbox.testkit');

const APP = { id: 'app-1', userId: 'owner-1', organizationId: 'org-1' };
const MODEL = {
    tables: [{ id: 'tbl_raw', key: 'p_raw', layer: 'raw', fields: [{ id: 'f1', key: 'id', type: 'text' }, { id: 'f2', key: 'v', type: 'number' }] }],
    connectors: [{ id: 'conn_p', kind: 'push', load: { target: 'tbl_raw', strategy: 'push', key: ['id'], version: { field: 'v', kind: 'number' } } }],
};
const stored = [];
const state = { limit: false, block: null };
const deps = inboxDeps({
    getApp: async () => APP, getModel: async () => MODEL, sourceBlock: async () => state.block,
    transaction: async (_app, fn) => fn(async (sql, params) => { if (sql.startsWith('INSERT INTO "_bf_inbox"')) stored.push(JSON.parse(params[2])); return { rows: [{ n: 0 }], changes: 0 }; }),
    take: async () => (state.limit ? { ok: false, retryAfterSecs: 7 } : { ok: true }),
});
const queued = deps.queued;

const servers = [];
after(async () => { for (const s of servers) await new Promise((resolve) => { s.closeAllConnections?.(); s.close(resolve); }); });

async function serve() {
    const app = express();
    applyBodyParsers(app);
    app.use('/api/studio-warehouse', makeStudioWarehouseInboxRouter(deps));
    app.use(terminalErrorHandler);
    const server = http.createServer(app);
    servers.push(server);
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    const base = `http://127.0.0.1:${server.address().port}/api/studio-warehouse/inbox`;
    return async (id, { secret, body = [{ id: 'a', v: 1 }], type = 'application/json', method = 'POST' } = {}) => {
        const res = await fetch(`${base}/${id}`, { method, body: method === 'GET' ? undefined : typeof body === 'string' ? body : JSON.stringify(body), headers: { 'content-type': type, ...(secret ? { authorization: `Bearer ${secret}` } : {}) } });
        const text = await res.text();
        return { status: res.status, text, headers: res.headers };
    };
}

test('a delivery with the secret is accepted: 202, nothing cached, one load queued, only the table\'s columns stored', async () => {
    const send = await serve();
    const { path, secret } = await issueInbox(APP, 'conn_p', deps);
    const id = path.split('/').pop();
    const res = await send(id, { secret, body: { events: [{ id: 'a', v: 2, admin: true }] } });
    assert.equal(res.status, 202, res.text);
    assert.deepEqual(JSON.parse(res.text), { accepted: 1 });
    assert.equal(res.headers.get('cache-control'), 'no-store');
    assert.deepEqual(stored.at(-1), [{ row_key: 'a', body_json: { id: 'a', v: '2' } }]);
    assert.equal(queued.length, 1);
});

test('no secret, a wrong secret, an unknown address, a malformed address and a source that may not load are one status and one body', async () => {
    const send = await serve();
    const { path, secret } = await issueInbox(APP, 'conn_p', deps);
    const id = path.split('/').pop();
    const answers = [await send(id), await send(id, { secret: 'bfi_wrong' }), await send('inb_unknown000000', { secret }), await send('x', { secret }), await send('INB%20..', { secret })];
    state.block = 'paused';
    try { answers.push(await send(id, { secret })); } finally { state.block = null; }
    for (const a of answers) {
        assert.equal(a.status, 404);
        assert.equal(a.text.replace(/"correlationId":"[^"]*"/, ''), answers[0].text.replace(/"correlationId":"[^"]*"/, ''));
    }
    assert.ok(!answers[0].text.includes('app-1'));
});

test('the address and the secret are checked before the body is read: without the secret a broken or oversized body is the same 404', async () => {
    const send = await serve();
    const { path, secret } = await issueInbox(APP, 'conn_p', deps);
    const id = path.split('/').pop();
    const before = stored.length;
    assert.equal((await send(id, { secret: 'bfi_wrong', body: '{not json' })).status, 404, 'a broken body is never parsed for a wrong secret');
    assert.equal((await send('inb_unknown000000', { secret, body: '{not json' })).status, 404, 'nor for an unknown address');
    process.env.STUDIO_WH_INBOX_BODY_MAX_BYTES = '50';
    try {
        const small = await serve();
        assert.equal((await small(id, { secret: 'bfi_wrong', body: [{ id: 'x'.repeat(200), v: 1 }] })).status, 404, 'an oversized body is never read for a wrong secret');
        assert.equal((await small(id, { body: [{ id: 'x'.repeat(200), v: 1 }] })).status, 404, 'nor without a secret');
    } finally { delete process.env.STUDIO_WH_INBOX_BODY_MAX_BYTES; }
    assert.equal(stored.length, before);
});

test('a body that is not JSON, one that is too large and one over the budget are refused before anything is stored', async () => {
    const send = await serve();
    const { path, secret } = await issueInbox(APP, 'conn_p', deps);
    const id = path.split('/').pop();
    const before = stored.length;
    assert.equal((await send(id, { secret, type: 'text/plain', body: 'x' })).status, 415);
    assert.equal((await send(id, { secret, body: '{not json' })).status, 400);
    process.env.STUDIO_WH_INBOX_BODY_MAX_BYTES = '50';
    try {
        const small = await serve();
        assert.equal((await small(id, { secret, body: [{ id: 'x'.repeat(200), v: 1 }] })).status, 413);
    } finally { delete process.env.STUDIO_WH_INBOX_BODY_MAX_BYTES; }
    state.limit = true;
    try {
        const limited = await send(id, { secret });
        assert.equal(limited.status, 429);
        assert.equal(limited.headers.get('retry-after'), '7');
    } finally { state.limit = false; }
    assert.equal(stored.length, before, 'nothing was stored');
});
