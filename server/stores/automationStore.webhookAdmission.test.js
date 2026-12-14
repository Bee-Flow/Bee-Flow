'use strict';

// Only the disposable PostgreSQL lane has independent sessions and real row locks.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID, createHash } = require('node:crypto');
const { startGuardedRun } = require('./automationStore/runHandoff');
const { verifyDeliverySignature } = require('../usecases/automation/webhookReceive.mts');
const { checkHeaderToken, checkWebhookSignature } = require('../usecases/automation/webhookSignature');

const enabled = process.env.REQUIRE_POSTGRES === '1';
const automationId = randomUUID();
const userId = randomUUID();
let pool, store;
const addresses = [];
const sha = value => createHash('sha256').update(value).digest('hex');

before(async () => {
    if (!enabled) return;
    pool = require('../db').pool;
    store = require('./automationStore');
    await store.initDB();
    await pool.query(`INSERT INTO automations(id, user_id, title, definition_json, is_active, is_draft)
        VALUES ($1, $2, 'Webhook admission', '{"trigger":{"id":"t","kind":"webhook"}}', TRUE, FALSE)`, [automationId, userId]);
});

after(async () => {
    if (!pool) return;
    try {
        await pool.query(`DELETE FROM automation_webhook_seen_nonces WHERE nonce = ANY($1::text[])`,
            [addresses.flatMap(id => [`${id}:once`, `keep:${id}:once`])]);
        await pool.query('DELETE FROM automations WHERE id = $1', [automationId]);
    } finally { await pool.end(); }
});

async function entry(mode = 'hmac') {
    const hook = await store.createWebhook(automationId, 't', { authMode: mode });
    addresses.push(hook.id);
    const header = mode === 'header_token';
    const args = {
        automationId, userId, version: 1, triggerKind: 'webhook', rootStepId: 't',
        webhookAdmission: {
            id: hook.id, mode, triggerStepId: 't', credentialHash: sha(header ? sha(hook.secret) : hook.secret),
            nonce: `${hook.id}:once`, retain: true,
        },
    };
    return { hook, args };
}

test('24 competing deliveries on both nonce formats start one run and the log follows its outcome', { skip: !enabled }, async () => {
    const { hook, args } = await entry();
    const results = await Promise.allSettled(Array.from({ length: 24 }, (_, index) => store.createRun({
        ...args, webhookAdmission: { ...args.webhookAdmission, retain: index % 2 === 0 },
    })));
    const accepted = results.filter(r => r.status === 'fulfilled');
    assert.equal(accepted.length, 1);
    assert.equal(results.filter(r => r.reason?.code === 'webhook_replay').length, 23);
    const run = accepted[0].value;
    assert.equal(run.status, 'queued');
    assert.equal(run.rootStepId, 't');
    assert.ok(!JSON.stringify(run).includes(args.webhookAdmission.credentialHash));
    await store.logWebhookDelivery({ webhookId: hook.id, status: 'accepted', runId: run.id, bodyBytes: 2 });
    const read = async () => (await store.recentWebhookDeliveries([hook.id], 20))[hook.id][0];
    assert.equal((await read()).runId, run.id);
    assert.equal((await read()).runStatus, 'queued');
    await store.updateRun(run.id, { status: 'success' });
    const child = await store.createRun({ automationId, userId, version: 1, triggerKind: 'form', parentRunId: run.id, rootRunId: run.id });
    await store.updateRun(child.id, { status: 'error' });
    assert.equal((await read()).runStatus, 'error');
    await pool.query('DELETE FROM automation_runs WHERE id = ANY($1::text[])', [[child.id, run.id]]);
    assert.equal((await read()).runId, null);
});

test('a failed insert rolls back nonce and last-seen time, so an identical retry works', { skip: !enabled }, async () => {
    const { hook, args } = await entry();
    await assert.rejects(startGuardedRun(args, async () => { throw new Error('insert refused'); }), /insert refused/);
    assert.equal((await store.getWebhook(hook.id)).lastSeenAt, null);
    assert.ok((await store.createRun(args)).id);
});

test('live version, owner, pause, trigger and deletion are checked again before the insert', { skip: !enabled }, async () => {
    const { hook, args } = await entry();
    for (const changed of [{ version: 7 }, { userId: randomUUID() }, { rootStepId: 'wrong' }, { isTest: true }]) {
        assert.equal(await store.createRun({ ...args, ...changed }), null);
    }
    await pool.query('UPDATE automations SET is_active = FALSE WHERE id = $1', [automationId]);
    assert.equal(await store.createRun(args), null);
    await pool.query('UPDATE automations SET is_active = TRUE WHERE id = $1', [automationId]);
    await store.deleteWebhook(hook.id, automationId);
    assert.equal(await store.createRun(args), null);
});

test('in-flight credentials follow the rotation overlap, also for header tokens', { skip: !enabled }, async () => {
    for (const mode of ['hmac', 'header_token']) {
        const { hook, args } = await entry(mode);
        await store.rotateWebhookSecret(hook.id, automationId, { overlapSeconds: 0 });
        assert.equal(await store.createRun(args), null);
        const second = await entry(mode);
        const sender = second.hook;
        await store.rotateWebhookSecret(sender.id, automationId, { overlapSeconds: 60 });
        if (mode === 'header_token') {
            const verified = await verifyDeliverySignature({ slug: sender.id, nonce: 'once', signature: '', token: sender.secret, body: {} },
                { store, checkToken: checkHeaderToken, check: checkWebhookSignature });
            assert.ok(verified.ok);
            assert.equal(verified.webhook.credentialHash, second.args.webhookAdmission.credentialHash);
        }
        assert.ok((await store.createRun(second.args)).id);
    }
});
