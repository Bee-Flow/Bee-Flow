'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
require('../../testUtils/automationWebhookStore.testkit');
const database = require('../../testUtils/automationRunDatabase').automationRunDatabase();
const { runs, create, storeStub } = database;
const webhooks = require('../../stores/automationStore/webhooks');
const log = require('../../stores/automationStore/webhookDeliveries');
Object.assign(storeStub, webhooks, log);
const { hmacHeader } = require('../../usecases/automation/webhookSignature');
const { draftRevision } = require('../../shared/automation/draftRevision');
const { serve } = require('../../testUtils/routeHarness');
const { startGuardedRun } = require('../../stores/automationStore/runHandoff');
const { verifyDeliverySignature } = require('../../usecases/automation/webhookReceive.mts');

const payload = { order: 'sample-1' };
const signed = (secret, nonce = 'delivery') => ({
    'X-BeeFlow-Nonce': nonce,
    'X-BeeFlow-Signature': hmacHeader(secret, nonce + '\n' + JSON.stringify(payload)),
});
const token = secret => ({ authorization: 'Bearer ' + secret });

async function example(t, id, authMode = 'hmac') {
    const trigger = { id: 'hook', type: 'trigger', kind: 'webhook' };
    const write = { id: 'write', type: 'http_request', method: 'POST', url: 'https://example.test/receipt' };
    const read = { id: 'read', type: 'set', fields: { order: { kind: 'ref', path: 'trigger.output.order' } } };
    await create(id, [read, write], [{ from: 'hook', to: 'read' }, { from: 'read', to: 'write' }], { triggers: [trigger] });
    await database.pg.query('UPDATE automations SET is_active = FALSE, is_draft = TRUE WHERE id = $1', [id]);
    const webhook = await webhooks.createWebhook(id, trigger.id, { authMode });
    const revision = draftRevision(await storeStub.getAutomation(id));
    const app = serve('/api/automation', require('./webhookTests'), { user: { id: 'owner' } });
    t.after(app.close);
    const receiver = serve('/api/automation', require('./events'), { user: null });
    t.after(receiver.close);
    const url = '/api/automation/' + id + '/webhook/' + webhook.id + '/test-address';
    const issue = async () => {
        const response = await app.call('POST', url, { body: { expectedRevision: revision } });
        assert.equal(response.status, 200, response.text);
        assert.equal(response.headers.get('cache-control'), 'private, no-store');
        return response.body;
    };
    const deliver = (slug, headers) => receiver.call('POST', '/api/automation/webhook/' + slug, { body: payload, headers });
    return { webhook, issue, deliver, app, url };
}

async function acceptedRun(id) {
    for (let i = 0; i < 80; i++) {
        const { rows } = await database.pg.query('SELECT * FROM automation_runs WHERE automation_id = $1', [id]);
        if (rows[0] && !['running', 'queued'].includes(rows[0].status)) {
            assert.equal(rows.length, 1);
            assert.equal(rows[0].status, 'success', rows[0].error);
            return rows[0];
        }
        await new Promise(resolve => setImmediate(resolve));
    }
    assert.fail('Run did not reach a terminal state');
}

test('a signed test checks the real sender once and enters the unpublished secondary root with simulated writes', async t => {
    const { issue, webhook, deliver } = await example(t, 'signed');
    const address = await issue();
    assert.ok(address.url.endsWith('/api/automation/webhook/' + address.id));
    assert.equal(address.authMode, 'hmac');
    const remaining = Date.parse(address.expiresAt) - Date.now();
    assert.ok(remaining > 540_000 && remaining <= 601_000);
    const stored = await database.pg.query('SELECT secret FROM automation_webhook_tests WHERE id = $1', [address.id]);
    assert.ok(!stored.rows[0].secret.includes(address.secret));
    assert.notEqual(address.secret, webhook.secret);
    const revision = draftRevision(await storeStub.getAutomation('signed'));
    const [listed] = await webhooks.getWebhooksForAutomation('signed', revision);
    assert.deepEqual(listed.testAddress, { id: address.id, expiresAt: address.expiresAt });
    assert.ok(!JSON.stringify(listed).includes(address.secret));
    assert.equal((await deliver(webhook.id, signed(address.secret))).status, 401);
    assert.equal((await deliver(address.id, signed(webhook.secret))).status, 401);
    assert.equal((await deliver(address.id, token(address.secret))).status, 401);
    const result = await deliver(address.id, signed(address.secret));
    assert.equal(result.status, 202, result.text);
    assert.deepEqual(result.body, { accepted: true, test: true });
    const row = await acceptedRun('signed');
    assert.equal(row.mode, 'dry_run');
    assert.equal(row.is_test, true);
    assert.equal(row.trigger_kind, 'webhook');
    assert.equal(row.root_step_id, 'hook');
    assert.equal(row.started_by_user_id, 'owner');
    const outputs = await runs.getRunSteps(row.id);
    assert.equal(outputs.find(s => s.stepId === 'read').output.order, 'sample-1');
    assert.equal(outputs.find(s => s.stepId === 'write').output._dryRun, true);
    assert.equal((await deliver(address.id, signed(address.secret, 'another'))).status, 401);
    assert.equal((await webhooks.getWebhook(webhook.id)).lastSeenAt, null);
    const recorded = (await database.pg.query('SELECT * FROM automation_webhook_deliveries WHERE run_id = $1', [row.id])).rows;
    assert.equal(recorded[0].status, 'test_accepted');
    const history = JSON.stringify([row, outputs, recorded, await webhooks.getWebhooksForAutomation('signed')]);
    assert.ok(!history.includes(address.secret) && !history.includes(webhook.secret));
});

test('header tokens expire and can be superseded, revoked, or invalidated by a production rotation', async t => {
    const { issue, webhook, deliver, app, url } = await example(t, 'tokens', 'header_token');
    const a = await issue();
    const b = await issue();
    assert.equal((await deliver(a.id, token(a.secret))).status, 401);
    assert.equal((await app.call('DELETE', url + '/' + b.id)).status, 200);
    assert.equal((await deliver(b.id, token(b.secret))).status, 401);
    const c = await issue();
    await webhooks.rotateWebhookSecret(webhook.id, 'tokens');
    assert.equal((await deliver(c.id, token(c.secret))).status, 401);
    const d = await issue();
    await database.pg.query('UPDATE automation_webhook_tests SET expires_at = NOW() WHERE id = $1', [d.id]);
    assert.equal((await deliver(d.id, token(d.secret))).status, 401);
    await webhooks.pruneWebhookNonces();
    const remaining = await database.pg.query('SELECT id FROM automation_webhook_tests WHERE id = $1', [d.id]);
    assert.deepEqual(remaining.rows, []);
    const e = await issue();
    assert.equal((await deliver(e.id, signed(e.secret))).status, 401);
    assert.equal((await deliver(e.id, token(e.secret))).status, 202);
    await acceptedRun('tokens');
    assert.equal((await deliver(e.id, token(e.secret))).status, 401);
});

test('a revision change invalidates both a pending delivery and an already verified proof', async t => {
    const exampleId = 'changed';
    const { issue, deliver } = await example(t, exampleId, 'header_token');
    const address = await issue();
    const verified = await verifyDeliverySignature({ slug: address.id, token: address.secret, nonce: '' }, {
        store: webhooks, check: () => ({ ok: false }), checkToken: require('../../usecases/automation/webhookSignature').checkHeaderToken,
    });
    assert.equal(verified.ok, true);
    const { testAddress, credentialHash, id } = verified.webhook;
    const args = {
        automationId: exampleId, userId: 'owner', version: 1, startedByUserId: 'owner',
        triggerKind: 'webhook', isTest: true, mode: 'dry_run', rootStepId: 'hook',
        webhookAdmission: { testAddress, credentialHash, id, triggerStepId: 'hook', mode: 'header_token' },
    };
    const fail = async () => { throw new Error('insertion interrupted'); };
    assert.equal(await startGuardedRun({ ...args, mode: 'live' }, fail), null);
    await assert.rejects(startGuardedRun(args, fail), /insertion interrupted/);
    assert.ok(await webhooks.getWebhook(address.id));
    await database.pg.query("UPDATE automations SET title = 'Updated' WHERE id = $1", [exampleId]);
    assert.equal(await startGuardedRun(args, fail), null);
    assert.equal((await deliver(address.id, token(address.secret))).status, 409);
});

async function directReply(t, id, status) {
    const trigger = { id: 'trigger', kind: 'webhook', type: 'trigger' };
    const response = { id: 'reply', type: 'webhook_response', replyCode: 'order_checked', replyStatus: status };
    const tail = { id: 'tail', type: 'set', fields: { received: { kind: 'ref', path: 'trigger.output.order' } } };
    await create(id, [response, tail], [{ from: trigger.id, to: response.id }, { from: response.id, to: tail.id }], { trigger });
    const webhook = await webhooks.createWebhook(id, trigger.id);
    const receiver = serve('/api/automation', require('./events'), { user: null });
    t.after(receiver.close);
    return receiver.call('POST', '/api/automation/webhook/' + webhook.id, { body: payload, headers: signed(webhook.secret) });
}

test('a live response can reject an order with a fixed public code while the run carries on', async t => {
    const result = await directReply(t, 'direct-reply', 422);
    assert.equal(result.status, 422, result.text);
    assert.deepEqual(result.body, { code: 'order_checked' });
    const row = await acceptedRun('direct-reply');
    const steps = await runs.getRunSteps(row.id);
    assert.equal(steps.find(s => s.stepId === 'reply').output.sent, true);
    assert.equal(steps.find(s => s.stepId === 'tail').output.received, payload.order);
    const delivery = await database.pg.query('SELECT status FROM automation_webhook_deliveries WHERE run_id = $1', [row.id]);
    assert.equal(delivery.rows[0].status, 'accepted');
});

test('a 204 endpoint sends no JSON and still records the run', async t => {
    const result = await directReply(t, 'empty-reply', 204);
    assert.equal(result.status, 204, result.text);
    assert.equal(result.text, '');
    await acceptedRun('empty-reply');
});
