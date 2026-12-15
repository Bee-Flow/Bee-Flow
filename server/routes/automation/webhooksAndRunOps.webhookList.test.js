/**
 * GET /:id/webhooks and POST /:id/webhook/:slug/rotate, as the owner reads them
 * (routes/automation/webhooksAndRunOps.js): each webhook with its newest deliveries
 * (what became of each, a size, a short hash) and never a secret; a rotation with the new
 * secret once and until when the previous one is accepted.
 *
 * No module mocking: a few store functions are swapped on the module object for the run.
 *
 * Run: cd server && node --test routes/automation/webhooksAndRunOps.webhookList.test.js
 */

'use strict';

const { test } = require('node:test');
const assert = require('node:assert');

const { useAutomationRoutes } = require('../../testUtils/automationRouteSwaps.testkit');

const asked = [];
const starts = [];
const definition = { trigger: { id: 't1', kind: 'manual' }, triggers: [{ id: 't2', kind: 'webhook' }] };

const api = useAutomationRoutes(() => [require('./webhooksAndRunOps')], ({ swap, automationStore, userStore, permissions }) => {
    swap(automationStore, 'getAutomation', async (id) => (id === 'a1' ? { id: 'a1', userId: 'owner', organizationId: 'org1', kind: 'automation', definition } : null));
    swap(require('../../core/automationRunner'), 'executeAutomation', async (a, options) => {
        starts.push({ automationId: a.id, options });
        options.onRunCreated({ id: 'test1' });
        return { id: 'test1', status: 'success', triggerPayload: options.triggerPayload };
    });
    swap(automationStore, 'getRunSteps', async () => [{ stepId: 'one' }]);
    swap(automationStore, 'listSharesForAutomation', async () => []);
    swap(userStore, 'getUser', async (id) => ({ id, organizationId: 'org1', groups: [] }));
    swap(permissions, 'hasPermissionInOrg', async () => false);
    swap(automationStore, 'getWebhooksForAutomation', async () => [
        { id: 'wh1', automationId: 'a1', lastSeenAt: null, triggerStepId: null, previousValidUntil: '2026-11-11T12:00:00.000Z' },
        { id: 'wh2', automationId: 'a1', lastSeenAt: null, triggerStepId: 't2', previousValidUntil: null },
    ]);
    swap(automationStore, 'recentWebhookDeliveries', async (ids, perWebhook) => {
        asked.push([ids, perWebhook]);
        return { wh1: [{ id: 'awd_1', status: 'accepted', bodyBytes: 31, bodyHash: 'ab'.repeat(32), receivedAt: '2026-11-11T10:00:00.000Z' }, { id: 'awd_0', status: 'bad_signature', bodyBytes: 2, bodyHash: null, receivedAt: '2026-11-11T09:00:00.000Z' }], wh2: [] };
    });
    swap(automationStore, 'rotateWebhookSecret', async (slug, automationId) => (slug === 'wh1' ? { id: slug, automationId, secret: 'ef'.repeat(32), previousValidUntil: '2026-11-11T12:00:00.000Z' } : null));
});

test('the owner reads each webhook with its newest deliveries and a short hash', async () => {
    const res = await api.call('GET', '/a1/webhooks', { user: { id: 'owner' } });
    assert.strictEqual(res.status, 200);
    assert.deepStrictEqual(asked, [[['wh1', 'wh2'], 20]]);
    assert.match(res.headers.get('cache-control'), /no-store/);
    const [wh1, wh2] = res.body.webhooks;
    assert.deepStrictEqual(wh1.deliveries, [
        { id: 'awd_1', status: 'accepted', bodyBytes: 31, bodyHash: 'abababababab', receivedAt: '2026-11-11T10:00:00.000Z' },
        { id: 'awd_0', status: 'bad_signature', bodyBytes: 2, bodyHash: null, receivedAt: '2026-11-11T09:00:00.000Z' },
    ]);
    assert.strictEqual(wh1.state, 'paused');
    assert.strictEqual(wh1.previousValidUntil, '2026-11-11T12:00:00.000Z');
    assert.ok(wh1.url.endsWith('/api/automation/webhook/wh1'));
    assert.deepStrictEqual(wh2.deliveries, []);
    assert.ok(!('secret' in wh1) && !('previousSecret' in wh1));
});

test('someone without access to the automation reads nothing', async () => {
    const res = await api.call('GET', '/a1/webhooks', { user: { id: 'stranger' } });
    assert.ok(res.status === 403 || res.status === 404);
    assert.strictEqual(res.body.webhooks, undefined);
});

test('a rotation answers the new secret once and until when the previous one is accepted', async () => {
    const res = await api.call('POST', '/a1/webhook/wh1/rotate', { user: { id: 'owner' } });
    assert.strictEqual(res.status, 200);
    assert.match(res.headers.get('cache-control'), /no-store/);
    assert.deepStrictEqual(res.body.webhook, { id: 'wh1', automationId: 'a1', secret: 'ef'.repeat(32), previousValidUntil: '2026-11-11T12:00:00.000Z' });
    assert.strictEqual((await api.call('POST', '/a1/webhook/nope/rotate', { user: { id: 'owner' } })).status, 404);
});

test('a webhook sample starts a real dry run on the selected secondary trigger and returns its id', async () => {
    const triggerPayload = { order: 123, items: [{ line: 'One' }] };
    const result = await api.call('POST', '/a1/webhook/wh2/test', {
        user: { id: 'owner' }, body: { triggerPayload, respond: 'created', pauses: 'real' },
    });
    assert.strictEqual(result.status, 202);
    assert.strictEqual(result.body.runId, 'test1');
    assert.strictEqual(starts.length, 1);
    const { options } = starts[0];
    assert.deepStrictEqual(options.triggerPayload, triggerPayload);
    assert.strictEqual(options.rootStepId, 't2');
    assert.strictEqual(options.mode, 'dry_run');
    assert.strictEqual(options.triggerKind, 'webhook');
    assert.strictEqual(options.pausesRequested, true);
    assert.strictEqual(options.startedByUserId, 'owner');
    assert.deepStrictEqual(options.triggerHeaders, { content_type: 'application/json' });
    assert.ok(!options.webhookAdmission);
});

test('the synchronous client receives a run with steps, including for an unscoped address', async () => {
    const result = await api.call('POST', '/a1/webhook/wh1/test', { user: { id: 'owner' }, body: {} });
    assert.strictEqual(result.status, 200);
    assert.strictEqual(result.body.run.id, 'test1');
    assert.deepStrictEqual(result.body.steps, [{ stepId: 'one' }]);
    assert.deepStrictEqual(starts.at(-1).options.triggerPayload, {});
    assert.strictEqual(starts.at(-1).options.rootStepId, null);
});

test('the test endpoint refuses a missing address, cross-user access, changed target and invalid inputs', async () => {
    const count = starts.length;
    const call = (body = {}, slug = 'wh2', id = 'owner') => api.call('POST', `/a1/webhook/${slug}/test`, { user: { id }, body });
    assert.strictEqual((await call({}, 'gone')).status, 404);
    assert.ok([403, 404].includes((await call({}, 'wh2', 'other')).status));
    assert.strictEqual((await call({ triggerPayload: 123 })).status, 400);
    assert.strictEqual((await call({ triggerStepId: 't1' })).status, 400);
    assert.strictEqual((await call({ mode: 'live' })).status, 400);
    assert.strictEqual((await call({ expectedRevision: '1'.repeat(64) })).status, 409);
    definition.triggers[0].kind = 'manual';
    try { assert.strictEqual((await call()).status, 409); }
    finally { definition.triggers[0].kind = 'webhook'; }
    assert.strictEqual(starts.length, count);
});
