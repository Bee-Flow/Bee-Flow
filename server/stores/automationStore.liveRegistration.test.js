'use strict';

/** Real pool connections check commit visibility and competing changes to the same live version. */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { commitLive } = require('../automation/commitLive');
const { draftRevision } = require('../shared/automation/draftRevision');
const enabled = process.env.REQUIRE_POSTGRES === '1';
const owner = randomUUID();
let pool, store;

before(async () => {
    if (!enabled) return;
    pool = require('../db').pool;
    store = require('./automationStore');
    await store.initDB();
});
after(async () => { if (pool) await pool.end(); });

const definition = {
    trigger: { id: 'files', kind: 'app_event', appEvent: { provider: 'nextcloud', event: 'file.new', filter: { path: '/' } } },
    triggers: [{ id: 'day', kind: 'schedule', schedule: { cron: '15 9 * * 1-5', tz: 'Europe/Amsterdam' } }],
    steps: [],
};

async function fixture(t) {
    const id = randomUUID();
    await pool.query(`INSERT INTO automations
        (id, user_id, title, definition_json, version, is_active, is_draft, trigger_type)
        VALUES ($1, $2, 'Local change', $3, 1, FALSE, TRUE, 'app_event')`, [id, owner, definition]);
    t.after(() => pool.query('DELETE FROM automations WHERE id = $1', [id]));
    return store.getAutomation(id);
}

const start = a => commitLive(store, { id: a.id, owner, action: 'activate', definition },
    db => db.publishWorkingCopy(a.id, {
        expectedVersion: a.version, expectedRevision: draftRevision(a), columns: { isActive: true, isDraft: false },
    }));
const pause = a => require('../automation/goLive').deactivateCore({
    automation: a, actorId: owner, deps: { store, wakeComplianceReview: () => {} },
});

function delivery(sub, extra = {}) {
    const subscription = { id: sub.id, userId: sub.userId, provider: sub.provider, event: sub.eventType, ...extra };
    return store.getAutomation(sub.automationId, { subscription });
}

async function rows(id) {
    return {
        active: (await store.getAutomation(id)).isActive,
        events: (await store.getSubscriptionsForAutomation(id)).map(s => [s.triggerStepId, s.lastCursor]),
        schedules: (await store.listSchedulesForAutomation(id)).map(s => s.triggerStepId),
    };
}

test('simultaneous activations or pauses commit once and leave one consistent set of listeners', { skip: !enabled }, async t => {
    const a = await fixture(t);
    const compete = async change => {
        const outcomes = await Promise.allSettled(Array.from({ length: 8 }, change));
        for (const r of outcomes) if (r.status === 'rejected') assert.equal(r.reason.code, 'automation_changed', r.reason.message);
        assert.equal(outcomes.filter(r => r.status === 'fulfilled').length, 1);
    };
    await compete(() => start(a));
    const live = await store.getAutomation(a.id);
    assert.deepEqual(await rows(a.id), { active: true, events: [['files', null]], schedules: ['day'] });
    const saved = await store.updateAutomation(a.id, { title: 'Newer' }, owner);
    await assert.rejects(pause(live), { code: 'automation_changed' });
    assert.deepEqual(await rows(a.id), { active: true, events: [['files', null]], schedules: ['day'] });
    await compete(() => pause(saved));
    assert.deepEqual(await rows(a.id), { active: false, events: [], schedules: [] });
});

test('failed registration rolls back publication and the event subscription created before the failure', { skip: !enabled }, async t => {
    const a = await fixture(t);
    const fail = {
        ...store,
        withLiveChange: change => store.withLiveChange(db => change({
            ...db,
            upsertSchedule: async () => {
                assert.deepEqual(await rows(a.id), { active: false, events: [], schedules: [] });
                throw new Error('schedule write unavailable');
            },
        })),
    };
    await assert.rejects(commitLive(fail, { id: a.id, owner, action: 'activate', definition },
        db => db.publishWorkingCopy(a.id, {
            expectedVersion: 1, expectedRevision: draftRevision(a), columns: { isActive: true },
        })), /schedule write unavailable/);
    assert.equal((await store.getAutomation(a.id)).liveVersion, null);
    assert.deepEqual(await rows(a.id), { active: false, events: [], schedules: [] });
});

test('publishing preserves polling position for the same owner and leaves unrelated schedules alone', { skip: !enabled }, async t => {
    const a = await fixture(t);
    await start(a);
    const [sub] = await store.getSubscriptionsForAutomation(a.id);
    const [slot] = await store.listSchedulesForAutomation(a.id);
    await store.updateSubscription(sub.id, { lastCursor: 'file-20' });
    const changed = { ...definition, trigger: { ...definition.trigger, appEvent: { ...definition.trigger.appEvent, filter: { path: '/Review' } } } };
    const updated = await store.updateAutomation(a.id, { definition: changed }, owner);
    await commitLive(store, { id: a.id, owner, action: 'publish', definition: changed, previousLive: definition },
        db => db.publishWorkingCopy(a.id, { expectedVersion: updated.version, expectedRevision: draftRevision(updated) }));
    const [after] = await store.getSubscriptionsForAutomation(a.id);
    assert.notEqual(after.id, sub.id);
    assert.equal(await delivery(sub), null, 'a queued event matched by an old filter must not run the new graph');
    assert.equal((await delivery(after)).id, a.id);
    assert.equal(await delivery(after, { event: 'mail.new' }), null);
    assert.equal(after.lastCursor, 'file-20');
    assert.equal(after.filter.path, '/Review');
    assert.deepEqual(await store.listSchedulesForAutomation(a.id), [slot]);
});

test('an ownership change switches event accounts without copying a cursor, and an old tab cannot trash it', { skip: !enabled }, async t => {
    const a = await fixture(t);
    await start(a);
    const live = await store.getAutomation(a.id);
    const [sub] = await store.getSubscriptionsForAutomation(a.id);
    const [slot] = await store.listSchedulesForAutomation(a.id);
    await store.updateSubscription(sub.id, { lastCursor: 'private' });
    const newOwner = randomUUID();
    const { automation } = await commitLive(store, {
        id: a.id, owner: newOwner, previousOwner: owner, action: 'transfer', definition, expectedRevision: draftRevision(live),
    }, db => db.transferAutomationOwner(a.id, { fromUserId: owner, toUserId: newOwner, byUserId: owner }));
    assert.equal(automation.userId, newOwner);
    const [changed] = await store.getSubscriptionsForAutomation(a.id);
    assert.equal(changed.userId, newOwner);
    assert.equal(await delivery(sub), null, 'a message for the former owner stays with that account');
    assert.equal(await delivery(changed, { userId: owner }), null);
    assert.equal((await delivery(changed)).userId, newOwner);
    assert.equal(changed.lastCursor, null);
    assert.deepEqual(await store.listSchedulesForAutomation(a.id), [slot]);
    const trash = row => commitLive(store, {
        id: a.id, owner: row.userId, action: 'pause', expectedRevision: draftRevision(row),
    }, db => db.trashAutomation(a.id, row.userId));
    await assert.rejects(trash(live), { code: 'automation_changed' });
    assert.deepEqual(await rows(a.id), { active: true, events: [['files', null]], schedules: ['day'] });
    await trash(automation);
    assert.equal(await store.getAutomation(a.id), null);
    assert.deepEqual(await store.listSchedulesForAutomation(a.id), []);
    assert.deepEqual(await store.getSubscriptionsForAutomation(a.id), []);
});

test('two simultaneous grants to an empty list never merge, and one batch can hold 200 principals', { skip: !enabled }, async t => {
    const a = await fixture(t);
    const { shareRevision } = require('../shared/automation/shareRevision.mts');
    const initial = shareRevision(a, []);
    const save = (grants, revision) => store.replaceSharesForAutomation(a.id, grants, owner, revision);
    const wanted = Array.from({ length: 200 }, () => ({ principalType: 'user', principalId: randomUUID(), role: 'view' }));
    const attempts = await Promise.allSettled(wanted.slice(0, 2).map(s => save([s], initial)));
    const rejected = attempts.filter(r => r.status === 'rejected');
    assert.equal(rejected.length, 1);
    assert.equal(rejected[0].reason.code, 'shares_changed');
    const first = await store.listSharesForAutomation(a.id);
    assert.equal(first.length, 1);
    const all = await save(wanted, shareRevision(a, first));
    assert.equal(all.length, 200);
    assert.equal(first[0].id, all[0].id);
    const revision = shareRevision(a, all);
    assert.equal(revision, shareRevision(a, [...all].reverse()));
    await save([], revision);
    await assert.rejects(store.transferAutomationOwner(a.id, {
        fromUserId: owner, toUserId: randomUUID(), byUserId: owner, expectedSharesRevision: revision,
    }), { code: 'shares_changed' });
    assert.equal((await store.getAutomation(a.id)).userId, owner);
});

test('changing a sibling trigger preserves queued work and the unchanged listener; editing that listener retires its work', { skip: !enabled }, async t => {
    process.env.MASTER_ENCRYPTION_KEY ||= randomUUID();
    const a = await fixture(t);
    await start(a);
    const [files] = await store.getSubscriptionsForAutomation(a.id);
    const publish = async (next, previousLive) => {
        const updated = await store.updateAutomation(a.id, { definition: next }, owner);
        await commitLive(store, { id: a.id, owner, action: 'publish', definition: next, previousLive },
            db => db.publishWorkingCopy(a.id, { expectedVersion: updated.version, expectedRevision: draftRevision(updated) }));
    };
    const pending = async () => (await pool.query('SELECT subscription_id FROM automation_event_deliveries WHERE subscription_id = $1', [files.id])).rows.length;
    await store.commitEventBatch(files, 'new-position', [{ path: '/doc' }]);
    assert.equal(await pending(), 1);
    const second = { id: 'incoming', kind: 'app_event', appEvent: { provider: 'gmail', event: 'mail.new' } };
    const withMail = { ...definition, triggers: [...definition.triggers, second] };
    await publish(withMail, definition);
    assert.equal(await pending(), 1, 'adding a second trigger leaves the first stream intact');
    const watchers = await store.getSubscriptionsForAutomation(a.id);
    assert.equal(watchers.length, 2);
    assert.equal(watchers.find(s => s.id === files.id).lastCursor, 'new-position');
    const inbox = watchers.find(s => s.triggerStepId === 'incoming');
    const changed = { ...withMail, trigger: { ...definition.trigger, appEvent: { ...definition.trigger.appEvent, filter: { path: '/other' } } } };
    await publish(changed, withMail);
    const next = await store.getSubscriptionsForAutomation(a.id);
    assert.equal(next.length, 2);
    assert.equal(next.find(s => s.triggerStepId === 'incoming').id, inbox.id);
    assert.equal(await pending(), 0, 'a changed filter cannot inherit a delivery matched before the change');
    assert.equal(await store.getSubscription(files.id), null);
});
