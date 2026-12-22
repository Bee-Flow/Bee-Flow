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
    await store.updateRun(child.id, { status: 'success', outcome: { code: 'partial' } });
    assert.equal((await read()).runStatus, 'partial');
    await pool.query('DELETE FROM automation_runs WHERE id = ANY($1::text[])', [[child.id, run.id]]);
    assert.equal((await read()).runId, null);
});

test('only one test delivery can consume the address and an aborted insert leaves it available', { skip: !enabled }, async () => {
    const { draftRevision } = require('../shared/automation/draftRevision');
    const { createWebhookTest } = require('./automationStore/webhookTests');
    for (const mode of ['hmac', 'header_token']) {
        const { hook, args } = await entry(mode);
        const revision = draftRevision(await store.getAutomation(automationId));
        const test = await createWebhookTest({ automationId, webhookId: hook.id, revision, createdBy: userId });
        const { testAddress } = await store.getWebhook(test.id);
        const credentialHash = sha(mode === 'header_token' ? sha(test.secret) : test.secret);
        const preview = { ...args, mode: 'dry_run', isTest: true, startedByUserId: userId,
            webhookAdmission: { ...args.webhookAdmission, credentialHash, testAddress } };
        assert.equal(await store.createRun({ ...preview, mode: 'live' }), null);
        await assert.rejects(startGuardedRun(preview, async () => { throw new Error('test insert refused'); }), /test insert refused/);
        assert.ok(await store.getWebhook(test.id));
        const attempts = await Promise.all(Array.from({ length: 16 }, () => store.createRun(preview)));
        const runs = attempts.filter(Boolean);
        assert.equal(runs.length, 1);
        assert.equal(runs[0].isTest, true);
        assert.equal(runs[0].mode, 'dry_run');
        assert.equal(await store.getWebhook(test.id), null);
        assert.equal((await store.getWebhook(hook.id)).lastSeenAt, null);
    }
});

test('only one replica can recover an admitted webhook and the original sender cannot replay it', { skip: !enabled }, async () => {
    const { claimQueuedRun } = require('./automationStore/queueRecovery');
    const { args } = await entry();
    const run = await store.createRun({
        ...args, mode: 'live', queueInput: {
            marker: randomUUID(), runOrgId: null, headers: { 'content-type': 'application/json' },
            stepId: null, decision: null,
        },
    });
    await pool.query("UPDATE automation_runs SET last_heartbeat_at = NOW() - INTERVAL '1 hour' WHERE id = $1", [run.id]);
    const claims = await Promise.all([1, 2].map(() => claimQueuedRun(60000, run.id, automationId)));
    const winners = claims.filter(Boolean);
    assert.equal(winners.length, 1);
    assert.equal(winners[0].run.id, run.id);
    assert.equal(winners[0].attempt, 1);
    assert.equal(winners[0].headers['content-type'], 'application/json');
    const start = queueAttempt => store.updateRun(run.id, { status: 'running' }, { status: 'queued', queueAttempt });
    assert.equal(await start(0), false);
    assert.equal(await start(1), true);
    assert.equal(await start(1), false);
    await assert.rejects(store.createRun(args), { code: 'webhook_replay' });
    await store.updateRun(run.id, { status: 'success' }, { status: 'running' });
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

test('queued triggers recheck cross-process cancellation, pause and ownership before taking a slot', { skip: !enabled }, async () => {
    const { args } = await entry();
    const run = await store.createRun(args);
    const guard = { runId: run.id, userId };
    const claim = () => store.markRunning(automationId, 'waiting', guard);
    assert.equal(await store.markRunning(automationId, 'active'), true);
    assert.equal(await claim(), false);
    assert.equal(await store.markRunning(automationId, 'other', { ...guard, userId: randomUUID() }), 'inactive');
    await pool.query('UPDATE automations SET is_active = FALSE WHERE id = $1', [automationId]);
    assert.equal(await claim(), 'inactive');
    await pool.query('UPDATE automations SET is_active = TRUE WHERE id = $1', [automationId]);
    assert.equal(await store.releaseAutomation(automationId, 'active', { lastStatus: 'success' }), true);
    await store.requestCancelRun(run.id);
    assert.equal(await claim(), 'cancelled');
    const other = await store.createRun((await entry()).args);
    assert.equal(await store.markRunning(automationId, 'second', { userId, runId: other.id }), true);
    assert.equal(await store.releaseAutomation(automationId, 'second', { lastStatus: 'success' }), true);
});

test('two independent process queues share a single PostgreSQL slot for 100 arrivals', { skip: !enabled }, async () => {
    const { TriggerWaitQueue } = require('../core/automationRunner/triggerWait.mts');
    const queues = [new TriggerWaitQueue(), new TriggerWaitQueue()];
    const order = [[], []];
    let active = 0;
    const arrivals = await pool.query(`INSERT INTO automation_runs
        (id, automation_id, version, user_id, trigger_kind, mode, status, started_at)
        SELECT $1::text || '-' || n, $1, 1, $2, 'webhook', 'live', 'queued', NOW()
          FROM generate_series(1,100) AS n RETURNING id`, [automationId, userId]);
    await Promise.all(arrivals.rows.map(async (run, i) => {
        const local = queues[i % 2];
        const attempt = () => store.markRunning(automationId, run.id, { runId: run.id, userId });
        const acquired = await local.acquire(automationId, attempt, { waitMs: 20_000, pollMs: 25 });
        assert.equal(acquired, true);
        assert.equal(++active, 1);
        order[i % 2].push(i);
        await store.updateRun(run.id, { status: 'success' });
        active--;
        assert.equal(await store.releaseAutomation(automationId, run.id, { lastStatus: 'success' }), true);
        local.released(automationId);
    }));
    for (const [processId, indices] of order.entries()) {
        assert.deepEqual(indices, Array.from({ length: 50 }, (_, i) => i * 2 + processId));
    }
});
