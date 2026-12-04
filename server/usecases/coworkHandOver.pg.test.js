// @typecheck
/**
 * Handing a cowork to a colleague (./coworkHandOver.mts), on the real Cowork store (PGlite): the colleague gets a new,
 * paused item with the plan to approve, the old item goes with its runs, and only a colleague of the same
 * organisation can receive it. The people, the automations and the bell are handed in.
 *
 * Run: cd server && node --test usecases/coworkHandOver.pg.test.js
 */

'use strict';

const { test } = require('node:test');
const assert = require('node:assert');
const { store } = require('../stores/coworkStore.testkit').coworkStoreOnPglite();
const { handOver, colleaguesOf } = require('./coworkHandOver.mts');

const PEOPLE = {
    ann: { id: 'ann', organizationId: 'org-a', status: 'active', displayName: 'Ann' },
    bob: { id: 'bob', organizationId: 'org-a', status: 'active', displayName: 'Bob' },
    eve: { id: 'eve', organizationId: 'org-b', status: 'active', displayName: 'Eve' },
};
const PLAN = { trigger: { id: 'trg', type: 'trigger', kind: 'schedule' }, steps: [{ id: 'a', type: 'set', values: {} }], edges: [{ from: 'trg', to: 'a' }] };

function deps() {
    /** @type {any[]} */
    const automations = [];
    /** @type {any[]} */
    const bells = [];
    return {
        automations, bells,
        deps: {
            getUser: async (/** @type {string} */ id) => /** @type {any} */ (PEOPLE)[id] ?? null,
            listMembers: async (/** @type {string} */ org) => Object.values(PEOPLE).filter((p) => p.organizationId === org),
            store,
            getAutomation: async () => null,
            createAutomation: async (/** @type {any} */ input) => { automations.push(input); return { id: `auto-${automations.length}` }; },
            notify: async (/** @type {any} */ n) => { bells.push(n); },
        },
    };
}

async function annsItem() {
    const s = await store.createSchedule({ userId: 'ann', title: 'Supplier radar', prompt: 'Summarise supplier mail.', repeatInterval: 'daily', nextRunAt: new Date(Date.now() + 86_400_000).toISOString() });
    const id = /** @type {{ id: string }} */ (s).id;
    await store.approvePlan({ scheduleId: id, automationId: 'auto-ann', definition: PLAN, permissions: { v: 1, grants: [], sends: 'none', ai: false, outsideText: false }, fingerprint: 'f'.repeat(64), approvedBy: 'ann' });
    const run = /** @type {string} */ (await store.markRunning(id, { triggerKind: 'manual' }));
    await store.markCompleted(id, 'Ann\'s supplier summary.', { runId: run });
    return /** @type {any} */ (await store.getSchedule(id));
}

test('the colleague gets a new, paused item with the plan to approve; the old item goes with its runs', async () => {
    const item = await annsItem();
    const w = deps();
    const { itemId } = await handOver({ item, toUserId: 'bob' }, w.deps);
    const fresh = /** @type {any} */ (await store.getSchedule(itemId));
    assert.deepStrictEqual([fresh.userId, fresh.title, fresh.isActive, fresh.planId], ['bob', 'Supplier radar', false, null]);
    assert.strictEqual(fresh.planAutomationId, 'auto-1', 'the plan is in an automation of Bob\'s own, not approved');
    assert.deepStrictEqual([w.automations[0].userId, w.automations[0].definition, w.automations[0].coworkScheduleId], ['bob', PLAN, itemId], 'the new item\'s own automation');
    assert.deepStrictEqual(await store.listRuns(itemId), [], 'none of Ann\'s runs came along');
    assert.strictEqual(await store.getSchedule(item.id), null, 'Ann\'s item is gone');
    assert.match(w.bells[0].message, /Ann handed you "Supplier radar"\. It is paused until you look at it and approve its plan\./);
    assert.strictEqual(w.bells[0].link, `/app/cowork/${itemId}`);
});

test('a draft plan goes without what was captured from the old owner\'s data: no trigger sample, pinned output, test data or connection', async () => {
    const s = await store.createSchedule({ userId: 'ann', title: 'Draft radar', prompt: 'Summarise supplier mail.', repeatInterval: 'daily', nextRunAt: new Date(Date.now() + 86_400_000).toISOString() });
    const id = /** @type {{ id: string }} */ (s).id;
    await store.attachPlanAutomation(id, 'auto-draft');
    const draft = {
        manualTriggerPayload: { from: 'supplier@example.com', subject: 'Invoice 42' },
        testCases: [{ input: { body: 'Ann\'s mail' } }],
        trigger: { id: 'trg', type: 'trigger', kind: 'manual' },
        steps: [
            { id: 'a', type: 'set', values: {}, pinnedOutput: { text: 'Ann\'s mail body' }, pinnedAt: '2026-12-01T00:00:00.000Z', pinnedSource: 'captured' },
            { id: 'h', type: 'http_request', url: 'https://api.example.com', auth: { connectionId: 'ann-credential' } },
        ],
        edges: [{ from: 'trg', to: 'a' }, { from: 'a', to: 'h' }],
    };
    const w = deps();
    w.deps.getAutomation = async () => ({ userId: 'ann', definition: draft });
    const item = /** @type {any} */ (await store.getSchedule(id));
    assert.strictEqual(item.planAutomationId, 'auto-draft');
    await handOver({ item, toUserId: 'bob' }, w.deps);
    const copied = w.automations[0].definition;
    assert.strictEqual(copied.manualTriggerPayload, undefined);
    assert.strictEqual(copied.testCases, undefined);
    assert.strictEqual(copied.steps[0].pinnedOutput, undefined);
    assert.strictEqual(copied.steps[1].auth, null);
    assert.deepStrictEqual(copied.edges, draft.edges, 'the steps themselves go along');
    assert.ok(draft.steps[0].pinnedOutput, 'the old owner\'s own draft is not touched');
});

test('only to an active colleague of the same organisation; a mail-started item stays', async () => {
    const item = await annsItem();
    const w = deps();
    for (const to of ['eve', 'nobody', 'ann']) {
        await assert.rejects(handOver({ item, toUserId: to }, w.deps), (/** @type {any} */ e) => e.status === 404, to);
    }
    await assert.rejects(handOver({ item: { ...item, triggerKind: 'app_event' }, toUserId: 'bob' }, w.deps), (/** @type {any} */ e) => e.status === 409);
    assert.ok(await store.getSchedule(item.id), 'nothing changed');
    assert.deepStrictEqual(await colleaguesOf(item, w.deps), [{ id: 'bob', name: 'Bob' }]);
});

test('the new item is never due in the moment before its pause; half a hand-over is none', async () => {
    const item = { ...(await annsItem()), nextRunAt: new Date(Date.now() - 60_000).toISOString() };
    const w = deps();
    const { itemId } = await handOver({ item, toUserId: 'bob' }, w.deps);
    const fresh = /** @type {any} */ (await store.getSchedule(itemId));
    assert.ok(new Date(fresh.nextRunAt).getTime() > Date.now() + 23 * 3_600_000, 'a past moment is not copied: the new item is not due');

    const other = await annsItem();
    const before = (/** @type {any[]} */ (await store.getSchedules('bob'))).length;
    const failing = deps();
    failing.deps.createAutomation = async () => { throw new Error('Studio is down.'); };
    await assert.rejects(handOver({ item: other, toUserId: 'bob' }, failing.deps), /Studio is down/);
    assert.ok(await store.getSchedule(other.id), 'Ann keeps her item');
    assert.strictEqual((/** @type {any[]} */ (await store.getSchedules('bob'))).length, before, 'no half-made item for Bob');
});

test('its owner\'s choices go along; a start on an event does not, and the new owner is told to choose one', async () => {
    const item = { ...(await annsItem()), triggerKind: 'webhook', monthlyBudget: 5, setup: { sendsTo: { me: true, others: ['sam@example.com'] }, askFirst: true } };
    const w = deps();
    const { itemId } = await handOver({ item, toUserId: 'bob' }, w.deps);
    const fresh = /** @type {any} */ (await store.getSchedule(itemId));
    assert.deepStrictEqual([fresh.triggerKind, fresh.inactiveReason, fresh.monthlyBudget, fresh.setup.sendsTo, fresh.setup.askFirst], ['schedule', 'choose_time', 5, { me: true, others: ['sam@example.com'] }, true]);
    assert.match(w.bells[0].message, /Choose when it starts/);
    const plain = deps();
    const second = await handOver({ item: await annsItem(), toUserId: 'bob' }, plain.deps);
    assert.strictEqual(/** @type {any} */ (await store.getSchedule(second.itemId)).inactiveReason, 'review', 'approving its steps puts it on');
});

test('the day of the month it was set to goes along: a short month does not keep it', async () => {
    const created = /** @type {any} */ (await store.createSchedule({ userId: 'ann', title: 'Month end', prompt: 'p', repeatInterval: 'monthly', timezone: 'Europe/Amsterdam', nextRunAt: '2027-02-28T09:00:00.000Z', anchorDay: 31 }));
    const { itemId } = await handOver({ item: /** @type {any} */ (await store.getSchedule(created.id)), toUserId: 'bob' }, deps().deps);
    const fresh = /** @type {any} */ (await store.getSchedule(itemId));
    assert.deepStrictEqual([fresh.anchorDay, fresh.nextRunAt], [31, '2027-02-28T09:00:00.000Z']);
});
