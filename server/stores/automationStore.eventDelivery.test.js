'use strict';

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { startGuardedRun } = require('./automationStore/runHandoff');
const { up } = require('../migrations/automation-event-deliveries-2026-12');
const enabled = process.env.REQUIRE_POSTGRES === '1';
let db, store;

before(async () => {
    if (!enabled) return;
    process.env.MASTER_ENCRYPTION_KEY ||= randomUUID();
    db = require('../db').pool;
    store = require('./automationStore');
    await store.initDB();
    // Exercise both installation and replay, even with a warm schema ledger.
    await up();
    await up();
});

after(async () => { if (db) await db.end(); });

async function stream(t, overrides = {}) {
    const automationId = randomUUID();
    const userId = randomUUID();
    await db.query(`INSERT INTO automations(id, user_id, title, version, definition_json, is_active, is_draft)
        VALUES ($1, $2, 'Delivery test', 1, '{}', TRUE, FALSE)`, [automationId, userId]);
    t.after(() => db.query('DELETE FROM automations WHERE id = $1', [automationId]));
    return store.createSubscription({
        userId, automationId, provider: 'nextcloud', eventType: 'mail.new', triggerStepId: 'mail',
        mode: 'polling', filter: { mailboxId: 22 }, ...overrides,
    });
}

const rows = async s => (await db.query('SELECT * FROM automation_event_deliveries WHERE subscription_id = $1 ORDER BY id', [s.id])).rows;
const runs = async s => (await db.query('SELECT * FROM automation_runs WHERE automation_id = $1', [s.automationId])).rows;
const argsFor = job => ({
    userId: job.source.userId, automationId: job.source.automationId, version: 1,
    rootStepId: job.source.triggerStepId, triggerKind: 'app_event',
    triggerPayload: store.openEventDelivery(job), eventLease: { ...job.lease, marker: 'test:' + job.lease.claimId },
});

test('polls competing for one cursor enqueue only the winning observation', { skip: !enabled }, async t => {
    const s = await stream(t);
    const message = { subject: 'private test subject', provider: 'other', event: 'ignored', messageId: 29 };
    const outcomes = await Promise.all(Array.from({ length: 12 }, (_, i) =>
        store.commitEventBatch(s, String(i), [message])));
    assert.equal(outcomes.filter(Boolean).length, 1);
    const fresh = await store.getSubscription(s.id);
    assert.equal(fresh.lastCursor, String(outcomes.findIndex(Boolean)));
    const pending = await rows(s);
    assert.equal(pending.length, 1);
    assert.equal(pending[0].sealed_payload.includes(message.subject), false);
    const [job] = await store.claimEventDeliveries(1);
    assert.deepEqual(store.openEventDelivery(job), { ...message, provider: s.provider, event: s.eventType });
    assert.throws(() => store.openEventDelivery({ ...job, source: { ...job.source, userId: randomUUID() } }));
    assert.throws(() => store.openEventDelivery({ ...job, sealed: JSON.stringify(message) }));
    assert.equal(await store.commitEventBatch(fresh, 'skip ahead', []), null, 'another poll cannot outrun a pending batch');
});

test('a lost cursor write or a failed run insert leaves recoverable work', { skip: !enabled }, async t => {
    const s = await stream(t);
    await assert.rejects(store.commitEventBatch(s, 'broken', [{ id: 1n }]));
    assert.equal((await store.getSubscription(s.id)).lastCursor, null);
    assert.equal((await rows(s)).length, 0);
    assert.deepEqual(await store.commitEventBatch(s, 'a', [{ id: 1 }]), { queued: 1 });
    const [job] = await store.claimEventDeliveries(1);
    await assert.rejects(startGuardedRun(argsFor(job), async () => { throw new Error('insert failed'); }), /insert failed/);
    assert.equal((await rows(s)).length, 1);
    assert.equal((await runs(s)).length, 0);
    await db.query("UPDATE automation_event_deliveries SET available_at = NOW() - INTERVAL '1 second' WHERE id = $1", [job.lease.id]);
    assert.equal(await store.createRun(argsFor(job)), null, 'already expired before another claim');
    assert.equal(await store.finishEventDelivery(job.lease, 'discard'), false, 'expired worker cannot discard the next attempt');
    const [again] = await store.claimEventDeliveries(1);
    assert.notEqual(again.lease.claimId, job.lease.claimId);
    assert.equal(await store.finishEventDelivery(job.lease, 'discard'), false);
    assert.equal(await store.createRun(argsFor(job)), null);
    const started = await Promise.all(Array.from({ length: 12 }, () => store.createRun(argsFor(again))));
    assert.equal(started.filter(Boolean).length, 1);
    assert.equal((await rows(s)).length, 0);
    assert.equal((await runs(s)).length, 1);
    assert.equal(await store.finishEventDelivery(again.lease, 'retry'), false, 'a lost reply cannot duplicate the admitted run');
});

test('a recovered serial delivery keeps its place and fences the original worker', { skip: !enabled }, async t => {
    const { claimQueuedRun } = require('./automationStore/queueRecovery');
    const s = await stream(t);
    await store.commitEventBatch(s, '2', [{ messageId: 42 }, { messageId: 43 }]);
    const [job] = await store.claimEventDeliveries(1);
    const args = argsFor(job);
    const run = await store.createRun({
        ...args, mode: 'live', queueInput: {
            marker: args.eventLease.marker, runOrgId: null, headers: null, stepId: null, decision: null,
        },
    });
    await db.query("UPDATE automation_runs SET last_heartbeat_at = NOW() - INTERVAL '1 hour' WHERE id = $1", [run.id]);
    await db.query("UPDATE automations SET running_started_at = NOW() - INTERVAL '1 hour' WHERE id = $1", [s.automationId]);
    const reaped = await store.reapStuckAutomations({ staleAfterMs: 60000 });
    assert.ok(!reaped.some(row => row.id === s.automationId));
    assert.deepEqual(await store.claimEventDeliveries(1), []);
    const claims = await Promise.all([1, 2].map(() => claimQueuedRun(60000, run.id, s.automationId)));
    assert.equal(claims.filter(Boolean).length, 1);
    const claim = claims.find(Boolean);
    assert.equal(claim.run.triggerPayload.messageId, 42);
    assert.equal(await store.releaseAutomation(s.automationId, args.eventLease.marker, { lastStatus: 'success' }), false);
    assert.deepEqual(await store.claimEventDeliveries(1), []);
    const guard = { runId: run.id, userId: s.userId, queueAttempt: claim.attempt };
    assert.equal(await store.markRunning(s.automationId, randomUUID(), guard), false);
    assert.equal(await store.markRunning(s.automationId, claim.marker, guard), true);
    const start = queueAttempt => store.updateRun(run.id, { status: 'running' }, { status: 'queued', queueAttempt });
    assert.equal(await start(0), false);
    assert.equal(await start(claim.attempt), true);
    assert.equal((await runs(s)).length, 1);
    await store.updateRun(run.id, { status: 'success' }, { status: 'running' });
    assert.equal(await store.releaseAutomation(s.automationId, claim.marker, { lastStatus: 'success' }), true);
    const [next] = await store.claimEventDeliveries(1);
    assert.equal(store.openEventDelivery(next).messageId, 43);
});

test('one head per subscription with ordered work, bounded retries and no double claim', { skip: !enabled }, async t => {
    const [a, b] = await Promise.all([stream(t), stream(t)]);
    await store.commitEventBatch(a, '4', [{ n: 1 }, { n: 2 }, { n: 3 }, { n: 4 }]);
    await store.commitEventBatch(b, '1', [{ n: 9 }]);
    const jobs = (await Promise.all(Array.from({ length: 8 }, () => store.claimEventDeliveries(4)))).flat();
    assert.deepEqual(jobs.map(j => store.openEventDelivery(j).n).sort(), [1, 9]);
    const head = jobs.find(j => j.source.id === a.id);
    assert.equal(await store.finishEventDelivery(head.lease, 'retry'), true);
    assert.deepEqual(await store.claimEventDeliveries(8), []);
    await db.query('UPDATE automation_event_deliveries SET available_at = NOW() WHERE id = $1', [head.lease.id]);
    for (const n of [1, 2, 3, 4]) {
        const [job] = await store.claimEventDeliveries(1);
        assert.equal(store.openEventDelivery(job).n, n);
        const args = argsFor(job);
        assert.ok(await store.createRun(args));
        assert.deepEqual(await store.claimEventDeliveries(2), [], 'waiting events cannot take an occupied slot');
        assert.equal(await store.releaseAutomation(a.automationId, args.eventLease.marker, { lastStatus: 'success' }), true);
    }
    assert.equal((await runs(a)).length, 4);
});

test('retired, paused, invalidated and changed sources never create a run', { skip: !enabled }, async t => {
    const s = await stream(t);
    for (const wrong of [{ userId: 'other' }, { automationId: 'other' }, { filter: null }, { eventType: 'other' },
        { provider: 'other' }, { triggerStepId: null }, { organizationId: 'other' }, { lastCursor: 'changed' }]) {
        assert.equal(await store.commitEventBatch({ ...s, ...wrong }, '1', [{}]), null);
    }
    await store.commitEventBatch(s, '2', [{ n: 2 }]);
    const [job] = await store.claimEventDeliveries(1);
    for (const forged of [{ userId: 'other' }, { version: 2 }, { rootStepId: 'other' },
        { triggerKind: 'manual' }, { triggerPayload: { provider: 'nextcloud', event: 'other' } }]) {
        assert.equal(await store.createRun({ ...argsFor(job), ...forged }), null);
    }
    await db.query('UPDATE automations SET is_active = FALSE WHERE id = $1', [s.automationId]);
    assert.equal(await store.createRun(argsFor(job)), null);
    await store.deleteSubscriptionsForAutomation(s.automationId);
    assert.equal((await rows(s)).length, 0);
    await db.query('UPDATE automations SET is_active = TRUE WHERE id = $1', [s.automationId]);
    assert.equal(await store.createRun(argsFor(job)), null);
    assert.equal((await runs(s)).length, 0);
});

test('a serial admission competes for the slot before consuming, while parallel execution stays available', { skip: !enabled }, async t => {
    const s = await stream(t);
    await store.commitEventBatch(s, '1', [{ id: 7 }]);
    const [job] = await store.claimEventDeliveries(1);
    const args = argsFor(job);
    assert.ok(await store.markRunning(s.automationId, 'another-run'));
    assert.equal(await store.createRun(args), null, 'busy serial slot leaves the event in the queue');
    assert.equal((await rows(s)).length, 1);
    assert.equal((await runs(s)).length, 0);
    const parallel = { ...args, eventLease: { ...args.eventLease, marker: null } };
    assert.equal(await store.createRun({ ...parallel, handoff: { kind: 'confirm', id: 'other' } }), null);
    assert.equal(await store.createRun({ ...parallel, formLease: {} }), null);
    assert.equal(await store.createRun({ ...parallel, webhookAdmission: {} }), null);
    assert.equal(await store.createRun({ ...parallel, mode: 'dry_run' }), null);
    assert.ok(await store.createRun(parallel));
    assert.equal((await runs(s)).length, 1);
    assert.equal(await store.releaseAutomation(s.automationId, 'another-run', { lastStatus: 'success' }), true);
});

test('retention expires even leased work, retaining new payloads during concurrent cleanup', { skip: !enabled }, async t => {
    const s = await stream(t);
    await store.commitEventBatch(s, '2', [{ id: 1 }, { id: 2 }]);
    const [job] = await store.claimEventDeliveries(1);
    await db.query("UPDATE automation_event_deliveries SET queued_at = NOW() - INTERVAL '25 hours' WHERE id = $1", [job.lease.id]);
    assert.equal(await store.createRun(argsFor(job)), null);
    const counts = await Promise.all([store.purgeExpiredEventDeliveries(), store.purgeExpiredEventDeliveries()]);
    assert.equal(counts[0] + counts[1], 1);
    const [fresh] = await store.claimEventDeliveries(1);
    assert.equal(store.openEventDelivery(fresh).id, 2);
});

test('a real polling pass stages its cursor, commits only matching mail and wakes only after commit', { skip: !enabled }, async t => {
    const bus = require('../automation/triggerBus');
    const s = await stream(t, { provider: 'gmail', lastCursor: '10',
        filter: { subjectContains: 'invoice', none: [{ from: 'blocked' }] } });
    const messages = [
        { from: 'blocked', subject: 'invoice' },
        { from: 'allowed', subject: 'note' },
        { from: 'allowed', subject: 'Invoice 17' },
    ];
    let fail = true, wakeups = 0;
    const provider = { users: {
        history: { list: async () => ({ data: { historyId: '13', history: messages.map((_, n) => ({
            id: String(n + 11), messagesAdded: [{ message: { id: String(n) } }],
        })) } }) },
        messages: { get: async ({ id }) => ({ data: { payload: {
            headers: Object.entries(messages[id]).map(([name, value]) => ({ name, value })),
        } } }) },
    } };
    bus._setDepsForTests({
        automationStore: {
            ...store,
            getPollingSubscriptions: async () => [await store.getSubscription(s.id)],
            // PostgreSQL text rejects a NUL. This fails at the actual SQL boundary.
            commitEventBatch: (source, next, events) => store.commitEventBatch(source, fail ? '\0' : next, events),
        },
        mayReadSource: async () => true,
        userStore: () => ({ getUser: async () => ({ provider: 'local' }) }),
        automationAuth: () => ({ buildUserAuth: async () => ({ accessToken: 'inert' }) }),
        googleClient: () => ({ createGoogleApiClient: async () => provider }),
        gmailTools: () => ({ extractAttachments: () => [] }),
        wakeWorker: () => { wakeups++; },
    });
    t.after(() => bus._setDepsForTests());
    await bus.runPollingPass();
    const failed = await store.getSubscription(s.id);
    assert.equal(failed.lastCursor, '10');
    assert.equal(failed.consecutiveFailures, 1);
    assert.equal((await rows(s)).length, 0);
    assert.equal(wakeups, 0);
    fail = false;
    await bus.runPollingPass();
    const saved = await store.getSubscription(s.id);
    assert.equal(saved.lastCursor, '13');
    assert.equal(saved.consecutiveFailures, 0);
    assert.equal(wakeups, 1);
    assert.equal((await rows(s)).length, 1);
    const [work] = await store.claimEventDeliveries(5);
    assert.equal(store.openEventDelivery(work).subject, 'Invoice 17');
    assert.equal(store.openEventDelivery(work).messageId, '2');
});

test('late mail, duplicate pushes, the next poll and a retry after admission produce exactly one copy per message and source', { skip: !enabled }, async t => {
    const anchor = JSON.stringify({ boxes: { 22: 11 } });
    const s = await stream(t, { lastCursor: anchor });
    const other = await stream(t, { lastCursor: anchor });
    const mail = messageId => ({ mailboxId: 22, accountId: 4, messageId, subject: 'private' });
    const send = (sub, n) => store.commitEventBatch(sub, sub.lastCursor, [mail(n)], 'push');
    assert.deepEqual(await send(s, 13), { queued: 1 });
    assert.deepEqual(await send(s, 12), { queued: 1 }, 'a later delivery can have an earlier id');
    assert.deepEqual(await send(other, 13), { queued: 1 }, 'sibling trigger gets its own copy');
    const again = await Promise.all(Array.from({ length: 15 }, () => send(s, '13')));
    assert.ok(again.every(attempt => attempt.queued === 0));
    assert.equal((await rows(s)).length, 2);
    assert.equal((await store.getSubscription(s.id)).lastCursor, anchor);
    await store.deleteSubscriptionsForAutomation(other.automationId);
    for (const id of [13, 12]) {
        const [work] = await store.claimEventDeliveries(1);
        const args = argsFor(work);
        assert.equal(args.triggerPayload.messageId, id);
        assert.ok(await store.createRun(args));
        assert.ok(await store.releaseAutomation(s.automationId, args.eventLease.marker, { lastStatus: 'success' }));
    }
    assert.deepEqual(await send(s, 12), { queued: 0 }, 'a completed run must not be queued again');
    const batch = [mail(12), mail(13), mail(14), mail(14)];
    assert.deepEqual(await store.commitEventBatch(s, '{"boxes":{"22":14}}', batch), { queued: 1 });
    assert.equal((await rows(s)).length, 1);
    const [only] = await store.claimEventDeliveries(4);
    assert.equal(store.openEventDelivery(only).messageId, 14);
});

test('a push and poll racing for one message share a receipt and expire only old receipts', { skip: !enabled }, async t => {
    const s = await stream(t, { lastCursor: 'old' });
    const message = { accountId: 3, mailboxId: 22, messageId: 1234567, subject: 'private' };
    const results = await Promise.all(Array.from({ length: 18 }, (_, i) =>
        store.commitEventBatch(s, 'new', [message], i % 2 ? 'push' : 'poll')));
    assert.equal(results.reduce((sum, x) => sum + (x?.queued ?? 0), 0), 1);
    assert.equal((await rows(s)).length, 1);
    const receipts = async () => (await db.query('SELECT fingerprint FROM automation_event_receipts WHERE subscription_id = $1', [s.id])).rows;
    const saved = await receipts();
    assert.equal(saved.length, 1);
    assert.match(saved[0].fingerprint, /^[a-f0-9]{64}$/);
    await store.purgeExpiredEventDeliveries();
    assert.deepEqual(await receipts(), saved);
    await db.query("UPDATE automation_event_receipts SET received_at = NOW() - INTERVAL '49 hours' WHERE subscription_id = $1", [s.id]);
    await store.purgeExpiredEventDeliveries();
    assert.deepEqual(await receipts(), []);
    assert.equal((await rows(s)).length, 1);
});

test('Graph and Gmail suppress the same new mail, while legitimate repeated changes never share a receipt', { skip: !enabled }, async t => {
    const gmail = await stream(t, { provider: 'gmail' });
    const graph = await stream(t, { provider: 'msgraph' });
    const drive = await stream(t, { provider: 'msgraph', eventType: 'file.changed' });
    for (const [sub, event] of [[gmail, { messageId: 'id' }], [graph, { resourceData: { id: 'id' } }], [drive, { resourceData: { id: 'id' } }]]) {
        const deliver = () => store.commitEventBatch(sub, null, [event], 'push');
        assert.deepEqual(await deliver(), { queued: 1 });
        assert.deepEqual(await deliver(), { queued: sub === drive ? 1 : 0 });
    }
});

test('a live Outlook inbox fills a missed push without repeating delivered mail', { skip: !enabled }, async t => {
    const { createMsGraphPollers } = require('../automation/triggerBus/pollers/msGraphMail.mts');
    const { stagePoll } = require('../automation/triggerBus/pollBatch.mts');
    const initial = JSON.stringify({ t: '2026-11-01T09:00:00Z', ids: [], m: 'own' });
    const s = await stream(t, { provider: 'msgraph', filter: null, mode: 'webhook', lastCursor: initial,
        externalRef: randomUUID(), expiresAt: new Date(Date.now() + 30 * 60_000) });
    const notification = { mailbox: 'me', resourceData: { id: 'delivered' } };
    assert.deepEqual(await store.commitEventBatch(s, null, [notification], 'push'), { queued: 1 });
    const [pushed] = await store.claimEventDeliveries(1);
    const args = argsFor(pushed);
    assert.ok(await store.createRun(args));
    assert.ok(await store.releaseAutomation(s.automationId, args.eventLease.marker, { lastStatus: 'success' }));
    const [due] = await store.getPollingSubscriptions();
    assert.equal(due?.id, s.id);
    assert.ok(due.lastPushAt);
    assert.equal(due.lastCursor, initial);
    const staged = stagePoll(due, store.getSubscription);
    const inbox = [{ id: 'missing', receivedDateTime: '2026-11-01T09:01:00Z' },
        { id: 'delivered', receivedDateTime: '2026-11-01T09:02:00Z' }];
    const poll = createMsGraphPollers({
        store: () => staged.store,
        microsoftSession: async () => ({ accessToken: 'inert', oauthProvider: 'microsoft' }),
        msGraphClient: () => ({ graphFetch: async () => ({ value: inbox }) }),
    })['mail.new'];
    const found = await poll(due, {});
    assert.deepEqual(found.map(e => e.resourceData.id), ['missing', 'delivered']);
    assert.deepEqual(await store.commitEventBatch(due, staged.cursor(), found), { queued: 1 });
    const [recovered] = await store.claimEventDeliveries(2);
    assert.equal(store.openEventDelivery(recovered).resourceData.id, 'missing');
    assert.deepEqual(JSON.parse((await store.getSubscription(s.id)).lastCursor).ids, ['delivered']);
    const run = argsFor(recovered);
    assert.ok(await store.createRun(run));
    assert.ok(await store.releaseAutomation(s.automationId, run.eventLease.marker, { lastStatus: 'success' }));
    assert.deepEqual(await store.getPollingSubscriptions(), []);
    assert.deepEqual(await store.commitEventBatch(s, null, [notification], 'push'), { queued: 0 });
    assert.equal((await runs(s)).length, 2);
});

test('Drive edits after a bulk import cannot become new files again after cursor eviction', { skip: !enabled }, async t => {
    for (const provider of ['google-drive', 'msgraph']) {
        const s = await stream(t, { provider, eventType: 'file.new', filter: null });
        const payload = id => provider === 'google-drive' ? { fileId: id } : { resourceData: { id } };
        const files = Array.from({ length: 505 }, (_, n) => payload('document-' + n));
        assert.deepEqual(await store.commitEventBatch(s, 'bulk', files), { queued: files.length });
        await db.query('DELETE FROM automation_event_deliveries WHERE subscription_id=$1', [s.id]);
        const edited = { ...files[0], name: 'renamed' };
        const fresh = payload('new');
        const next = await store.commitEventBatch({ ...s, lastCursor: 'bulk' }, 'edit', [edited, fresh, fresh]);
        assert.deepEqual(next, { queued: 1 });
        assert.equal((await rows(s)).length, 1);
    }
});

test('ten independent database clients admit the oldest three runs, release on pause and refill once', { skip: !enabled }, async t => {
    const { userId, automationId } = await stream(t);
    const capacity = 3;
    const run = { userId, automationId, version: 1, triggerKind: 'manual', capacity };
    const pending = await Promise.all(Array.from({ length: 10 }, () => store.createRun(run)));
    const attempt = id => store.startWithinCapacity({ automationId, userId, runId: id, capacity, requireActive: true });
    const ordered = async status => (await db.query(
        'SELECT id FROM automation_runs WHERE automation_id = $1 AND status = $2 ORDER BY created_at, id',
        [automationId, status],
    )).rows.map(r => r.id);
    const expected = await ordered('queued');
    const admitted = await Promise.all(pending.map(r => attempt(r.id)));
    assert.equal(admitted.filter(Boolean).length, 3);
    assert.deepEqual(await ordered('running'), expected.slice(0, 3));
    await store.updateRun(expected[1], { status: 'awaiting_approval' });
    const next = await Promise.all(expected.slice(3).reverse().map(attempt));
    assert.equal(next.filter(Boolean).length, 1);
    assert.deepEqual(await ordered('running'), [expected[0], expected[2], expected[3]]);
    assert.equal(await attempt(expected[3]), 'cancelled', 'another worker cannot enter the same row twice');
});

test('a full bounded queue refuses new starts before consuming their event', { skip: !enabled }, async t => {
    const s = await stream(t);
    const capacity = 1;
    const { MAX_QUEUED_RUNS } = require('./automationStore/runCapacity');
    await db.query(
        `INSERT INTO automation_runs (id, automation_id, user_id, trigger_kind, version, status, root_run_id)
         SELECT $1 || '-' || n, $1, $2, 'manual', 1, 'queued', $1 || '-' || n
           FROM generate_series(1, $3::int) n`, [s.automationId, s.userId, MAX_QUEUED_RUNS + capacity],
    );
    await store.commitEventBatch(s, 'pending', [{ id: 1 }]);
    const [job] = await store.claimEventDeliveries(1);
    const args = { ...argsFor(job), capacity, eventLease: { ...job.lease, marker: null } };
    await assert.rejects(() => store.createRun(args), { status: 429, code: 'automation_queue_full' });
    assert.equal((await rows(s)).length, 1);
    await db.query('DELETE FROM automation_runs WHERE automation_id = $1', [s.automationId]);
    assert.ok(await store.createRun(args));
    assert.equal((await rows(s)).length, 0);
});
