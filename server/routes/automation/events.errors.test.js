/**
 * The inbound event webhooks answer failures through the terminal handler
 * (routes/automation/events.js): a dispatch that throws is the generic 500
 * with a correlationId, and an unconfigured GitHub secret is a 503 with a code.
 * GitHub, Google and Microsoft retry on any 5xx, so the JSON body is harmless.
 *
 * Run: cd server && node --test routes/automation/events.errors.test.js
 */

'use strict';

process.env.NODE_ENV = 'test';
process.env.SESSION_SECRET = process.env.SESSION_SECRET || 'validation-test-session-secret-000000';

const test = require('node:test');
const assert = require('node:assert');
const h = require('../../testUtils/routeHarness');

h.recordDb();
const triggerBus = require('../../automation/triggerBus');
const configStore = require('../../stores/configStore');
const { api } = h.routeUnderTest(test, '/api/automation', () => require('./events'));

const realDispatch = triggerBus.dispatchEvent;
const realGetSecret = configStore.getSecret;
const realGetConfig = configStore.getConfig;
test.afterEach(() => {
    triggerBus.dispatchEvent = realDispatch;
    configStore.getSecret = realGetSecret;
    configStore.getConfig = realGetConfig;
});

function assertGeneric500(res) {
    assert.strictEqual(res.status, 500, res.text);
    assert.strictEqual(res.body.error, 'Internal server error');
    assert.ok(res.body.correlationId, 'the sender can quote a correlationId');
    assert.doesNotMatch(res.text, /bus down/);
}

test('a failing dispatch is the generic 500 on the gmail hook', async () => {
    triggerBus.dispatchEvent = async () => { throw new Error('bus down'); };
    const data = Buffer.from(JSON.stringify({ emailAddress: 'a@b.test' })).toString('base64');
    assertGeneric500(await api.call('POST', '/api/automation/events/gmail', { body: { message: { data } } }));
    assert.strictEqual((await api.call('POST', '/api/automation/events/gmail', { body: {} })).status, 204);
});

test('the github hook without a secret is a 503 with a code', async () => {
    configStore.getSecret = async () => null;
    const res = await api.call('POST', '/api/automation/events/github', { body: { zen: 'x' } });
    assert.strictEqual(res.status, 503, res.text);
    assert.strictEqual(res.body.code, 'github_webhooks_unconfigured');
    assert.strictEqual(res.body.error, 'GitHub webhooks not configured');
});

test('the github hook: a failing dispatch is the generic 500', async () => {
    const crypto = require('crypto');
    configStore.getSecret = async () => 'secret';
    triggerBus.dispatchEvent = async () => { throw new Error('bus down'); };
    const body = { zen: 'x' };
    const sig = 'sha256=' + crypto.createHmac('sha256', 'secret').update(JSON.stringify(body)).digest('hex');
    assertGeneric500(await api.call('POST', '/api/automation/events/github', { body, headers: { 'X-Hub-Signature-256': sig } }));
});

test('the github hook: a signature with non-ASCII characters of the right length is a 401, not a 500', async () => {
    const crypto = require('crypto');
    configStore.getSecret = async () => 'secret';
    let dispatched = 0;
    triggerBus.dispatchEvent = async () => { dispatched += 1; return []; };
    const body = { zen: 'x' };
    const good = 'sha256=' + crypto.createHmac('sha256', 'secret').update(JSON.stringify(body)).digest('hex');
    // A header value arrives latin1-decoded: one such character is two UTF-8
    // bytes, so the string length matches while the byte length does not.
    const forged = good.slice(0, -1) + 'é';
    const res = await api.call('POST', '/api/automation/events/github', { body, headers: { 'X-Hub-Signature-256': forged } });
    assert.strictEqual(res.status, 401, res.text);
    assert.strictEqual(dispatched, 0);
});

test('the msgraph hook: only a notification carrying the subscription\'s own clientState is dispatched', async () => {
    const automationStore = require('../../stores/automationStore');
    const realLookup = automationStore.getSubscriptionByExternalRef;
    automationStore.getSubscriptionByExternalRef = async () => ({ id: 'sub1', userId: 'u1', eventType: 'mail.new', clientState: 'expected-state' });
    const seen = [];
    const direct = triggerBus.dispatchToSubscription;
    triggerBus.dispatchToSubscription = (sub, e) => {
        seen.push({ id: sub.id, ...e });
        return [];
    };
    triggerBus.dispatchEvent = async () => { seen.push('wrong: sibling fan-out'); return []; };
    try {
        const res = await api.call('POST', '/api/automation/events/msgraph', { body: { value: [
            { subscriptionId: 's', clientState: 'expected-state', tag: 'match' },
            { subscriptionId: 's', clientState: 'expected-staté', tag: 'same-length-other-bytes' },
            { subscriptionId: 's', clientState: 'wrong', tag: 'wrong' },
            { subscriptionId: 's', clientState: ['expected-state'], tag: 'not-text' },
            { subscriptionId: 's', tag: 'absent' },
        ] } });
        assert.strictEqual(res.status, 202, res.text);
        const missing = { id: 'old', userId: 'u1', eventType: 'mail.new', clientState: null };
        automationStore.getSubscriptionByExternalRef = async () => missing;
        await api.call('POST', '/api/automation/events/msgraph', { body: { value: [{ subscriptionId: 'old' }] } });
        assert.deepStrictEqual(seen, [{
            id: 'sub1', provider: 'msgraph', event: 'mail.new', payload: { subscriptionId: 's', tag: 'match', mailbox: 'me' },
        }]);
    } finally {
        triggerBus.dispatchToSubscription = direct;
        automationStore.getSubscriptionByExternalRef = realLookup;
    }
});

test('the github hook reads its secret decrypted: a row the server encrypted at start-up still verifies', async () => {
    const crypto = require('crypto');
    // What the config table holds after a restart, and what getSecret makes of it.
    configStore.getConfig = async () => ({ v: 1, iv: 'x', tag: 'y', data: 'z' });
    configStore.getSecret = async () => 'secret';
    let dispatched = 0;
    triggerBus.dispatchEvent = async () => { dispatched += 1; return []; };
    const body = { zen: 'x' };
    const sig = 'sha256=' + crypto.createHmac('sha256', 'secret').update(JSON.stringify(body)).digest('hex');
    const res = await api.call('POST', '/api/automation/events/github', { body, headers: { 'X-Hub-Signature-256': sig, 'X-GitHub-Event': 'ping' } });
    assert.notStrictEqual(res.status, 401, res.text);
    assert.ok(res.status < 300, res.text);
    assert.strictEqual(dispatched, 1);
});

test('Graph retries a temporary lookup or durable dispatch failure; invalid notifications are ignored', async t => {
    const store = require('../../stores/automationStore');
    const lookup = store.getSubscriptionByExternalRef;
    const dispatch = triggerBus.dispatchToSubscription;
    t.after(() => {
        store.getSubscriptionByExternalRef = lookup;
        triggerBus.dispatchToSubscription = dispatch;
    });
    const send = async value => api.call('POST', '/api/automation/events/msgraph', { body: { value } });
    const reports = [{ subscriptionId: 'current', clientState: 'valid' }];
    store.getSubscriptionByExternalRef = async () => { throw new Error('subscription lookup unavailable'); };
    assert.strictEqual((await send(reports)).status, 503);
    assert.strictEqual((await send([null, 1, {}, { subscriptionId: ['not-text'] }])).status, 202);
    store.getSubscriptionByExternalRef = async () => ({ id: 't', userId: 'owner', eventType: 'mail.new', clientState: 'valid' });
    triggerBus.dispatchToSubscription = async () => { throw new Error('private payload marker'); };
    const res = await send(reports);
    assert.strictEqual(res.status, 503);
    assert.ok(!res.text.includes('private payload marker'));
    triggerBus.dispatchToSubscription = async () => [];
    assert.strictEqual((await send(reports)).status, 202);
});
