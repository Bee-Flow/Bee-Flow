// @typecheck
'use strict';

/**
 * A14 — inbound webhook: trigger.output stays the RAW POST body; request
 * headers ride additively (allowlisted, auth pair stripped, snake_cased) into
 * executeAutomation as `triggerHeaders`.
 *
 * Handler invoked directly with a mocked store/runner — same harness family
 * as crud.multiTrigger.test.js.
 *
 * Run: node --test routes/automation/events.webhookPayload.test.js
 */
const { test } = require('node:test');
const assert = require('node:assert');
const path = require('path');
const crypto = require('crypto');

const SERVER = path.resolve(__dirname, '..', '..');
const { mockModule: mock } = require('../../testUtils/moduleMock');

const SECRET = 'shh'.repeat(12);
const TOKEN = 'tok'.repeat(16);
const tokenHash = crypto.createHash('sha256').update(TOKEN).digest('hex');
let executions = [];
const nonceCalls = [];

mock(path.join(SERVER, 'stores/automationStore'), {
    getWebhook: async (slug) => (slug === 'hook1' ? { id: 'hook1', automationId: 'auto1', secret: SECRET, triggerStepId: 'trg2' }
        : slug === 'tokhook' ? { id: 'tokhook', automationId: 'auto1', authMode: 'header_token', secret: null, previousSecret: null, tokenHash, previousTokenHash: null, triggerStepId: 'trg2' }
            : null),
    logWebhookDelivery: async () => {},
    getAutomation: async () => ({ id: 'auto1', isActive: true, isDraft: false, definition: { trigger: { id: 'trg1', kind: 'manual' }, triggers: [{ id: 'trg2', kind: 'webhook' }] } }),
});
mock(path.join(SERVER, 'automation/triggerBus'), { dispatchEvent: async () => [] });
mock(path.join(SERVER, 'core/automationRunner'), {
    executeAutomation: async (automation, opts) => {
        const { nonce, retain } = opts.webhookAdmission;
        nonceCalls.push({ nonce, options: { retain } });
        executions.push({ automation, opts });
        opts.onRunCreated({ id: 'run1' });
        return { id: 'run1' };
    },
});

const eventsRouter = require('./events');

function findHandler(router, method, routePath) {
    for (const layer of router.stack) {
        if (layer.route && layer.route.path === routePath && layer.route.methods[method]) {
            return layer.route.stack[layer.route.stack.length - 1].handle;
        }
    }
    throw new Error(`route not found: ${method} ${routePath}`);
}

const handler = findHandler(eventsRouter, 'post', '/webhook/:slug');

function makeRes() {
    const res = { statusCode: 200, body: null };
    res.status = (c) => { res.statusCode = c; return res; };
    res.json = (b) => { res.body = b; return res; };
    return res;
}

function signedReq(body, extraHeaders = {}) {
    const nonce = 'nonce-1';
    const sig = 'sha256=' + crypto.createHmac('sha256', SECRET).update(`${nonce}\n${JSON.stringify(body)}`).digest('hex');
    const headers = {
        'content-type': 'application/json',
        'user-agent': 'curl/8',
        'x-beeflow-signature': sig,
        'x-beeflow-nonce': nonce,
        ...extraHeaders,
    };
    return {
        params: { slug: 'hook1' },
        body,
        headers,
        get: (name) => headers[String(name).toLowerCase()],
    };
}

const flushAsync = () => new Promise(r => setImmediate(() => setImmediate(r)));

test('trigger.output is the raw POST body; headers ride separately, snake_cased, auth pair stripped', async () => {
    executions = [];
    const res = makeRes();
    await handler(signedReq({ orderId: 123, body: 'not a wrapper' }, { 'x-correlation-id': 'abc' }), res);
    await flushAsync();

    assert.strictEqual(res.statusCode, 202);
    assert.strictEqual(executions.length, 1);
    const { opts } = executions[0];
    // The body IS the payload — no {body, headers} wrapper.
    assert.deepStrictEqual(opts.triggerPayload, { orderId: 123, body: 'not a wrapper' });
    // Headers: allowlisted + snake_cased for bind.js's dotted-path grammar.
    assert.strictEqual(opts.triggerHeaders.content_type, 'application/json');
    assert.strictEqual(opts.triggerHeaders.user_agent, 'curl/8');
    assert.strictEqual(opts.triggerHeaders.x_correlation_id, 'abc');
    // The BeeFlow auth pair must never reach run state / run history.
    assert.ok(!('x_beeflow_signature' in opts.triggerHeaders));
    assert.ok(!('x_beeflow_nonce' in opts.triggerHeaders));
    // Multi-trigger seeding unchanged.
    assert.strictEqual(opts.rootStepId, 'trg2');
});

test('non-allowlisted headers are dropped', async () => {
    executions = [];
    await handler(signedReq({ a: 1 }, {
        authorization: 'Bearer nope', cookie: 'session=1', 'X-API-KEY': 'no', 'x-apiKey': 'no', 'x-auth-token': 'no',
        'x-forwarded-for': 'no', 'X-Webhook-Secret': 'no', 'X-Hub-Signature-256': 'no', 'x.access': 'no',
        'x-signature': 'no', 'x_session': 'no', 'x-access_token': 'no', 'x-proxy-authorization': 'no',
    }), makeRes());
    await flushAsync();
    const h = executions[0].opts.triggerHeaders;
    assert.deepStrictEqual(h, { content_type: 'application/json', user_agent: 'curl/8' });
});

test('a bad signature still 401s (guard unchanged)', async () => {
    executions = [];
    const req = signedReq({ a: 1 });
    req.headers['x-beeflow-signature'] = 'sha256=' + '0'.repeat(64);
    const res = makeRes();
    await handler(req, res);
    await flushAsync();
    assert.strictEqual(res.statusCode, 401);
    assert.deepStrictEqual(res.body, { error: 'Delivery not accepted' });
    assert.strictEqual(executions.length, 0);
});

test('an address that names no webhook answers like a bad signature', async () => {
    executions = [];
    const req = signedReq({ a: 1 });
    req.params = { slug: 'nobody' };
    const res = makeRes();
    await handler(req, res);
    await flushAsync();
    assert.strictEqual(res.statusCode, 401);
    assert.deepStrictEqual(res.body, { error: 'Delivery not accepted' });
    assert.strictEqual(executions.length, 0);
});

test('a delivery without a timestamp keeps its nonce past the 24 h sweep; a timestamped one does not', async () => {
    nonceCalls.length = 0;
    await handler(signedReq({ a: 1 }), makeRes());
    assert.deepStrictEqual(nonceCalls[0], { nonce: 'hook1:nonce-1', options: { retain: true } });

    const ts = String(Math.floor(Date.now() / 1000));
    const body = { a: 2 };
    const req = signedReq(body, { 'x-beeflow-timestamp': ts });
    req.headers['x-beeflow-signature'] = 'sha256=' + crypto.createHmac('sha256', SECRET).update(`nonce-1\n${ts}\n${JSON.stringify(body)}`).digest('hex');
    const res = makeRes();
    await handler(req, res);
    await flushAsync();
    assert.strictEqual(res.statusCode, 202);
    assert.deepStrictEqual(nonceCalls[1], { nonce: 'hook1:nonce-1', options: { retain: false } });
});

// ── A webhook in header_token mode ─────────────────────────────────────────

function tokenReq(body, headers = {}, query = {}) {
    const all = { 'content-type': 'application/json', ...headers };
    return { params: { slug: 'tokhook' }, query, body, headers: all, get: (name) => all[String(name).toLowerCase()] };
}

test('a header_token webhook accepts its token as Authorization: Bearer or X-BeeFlow-Token, and never passes it on', async () => {
    for (const headers of [{ authorization: `Bearer ${TOKEN}` }, { 'x-beeflow-token': TOKEN }]) {
        executions = [];
        const res = makeRes();
        await handler(tokenReq({ a: 1 }, headers), res);
        await flushAsync();
        assert.strictEqual(res.statusCode, 202, JSON.stringify(Object.keys(headers)));
        assert.strictEqual(executions.length, 1);
        const h = executions[0].opts.triggerHeaders;
        assert.ok(!('x_beeflow_token' in h) && !('authorization' in h), 'the token never reaches run state');
        assert.ok(!JSON.stringify(h).includes(TOKEN));
    }
});

test('a header_token webhook refuses its token in the query string, and a wrong token', async () => {
    for (const req of [
        tokenReq({ a: 1 }, {}, { token: TOKEN, access_token: TOKEN }),
        tokenReq({ a: 1 }, { authorization: `Bearer ${'x'.repeat(48)}` }),
        tokenReq({ a: 1 }, { authorization: `Basic ${TOKEN}` }),
    ]) {
        executions = [];
        const res = makeRes();
        await handler(req, res);
        await flushAsync();
        assert.strictEqual(res.statusCode, 401);
        assert.deepStrictEqual(res.body, { error: 'Delivery not accepted' });
        assert.strictEqual(executions.length, 0);
    }
});

test('a signed webhook is not opened by a token', async () => {
    executions = [];
    const req = tokenReq({ a: 1 }, { authorization: `Bearer ${SECRET}`, 'x-beeflow-token': SECRET });
    req.params.slug = 'hook1';
    const res = makeRes();
    await handler(req, res);
    await flushAsync();
    assert.strictEqual(res.statusCode, 401);
    assert.strictEqual(executions.length, 0);
});
