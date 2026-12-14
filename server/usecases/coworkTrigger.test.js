const {test} = require('node:test');
const assert = require('node:assert/strict');
const {planTriggerUpdate} = require('./coworkTrigger');

test('file subscriptions follow explicit pause and resume, including retries', async () => {
    const existing = {id: 'files', userId: 'owner', triggerKind: 'file'};
    const update = body => planTriggerUpdate({existing, body, userId: 'owner', resolvedAgentId: null, session: {}, resolveAgentId: async () => null});
    for (const isActive of [false, false, true]) assert.equal((await update({isActive})).syncs, true);
    assert.equal((await update({title: 'Invoices'})).syncs, false);
});

test('a mail task without an agent can be changed while it runs as its steps, and not otherwise', async () => {
    const mail = {provider: 'gmail', event: 'mail.new', filter: {}};
    const update = (existing, body) => planTriggerUpdate({existing: {id: 'm', userId: 'owner', triggerKind: 'app_event', trigger: mail, isActive: false, agentId: null, ...existing}, body, userId: 'owner', resolvedAgentId: undefined, session: {}, resolveAgentId: async () => null});
    assert.equal((await update({setup: {steps: 'wanted'}}, {title: 'Renamed'})).kind, 'app_event');
    assert.equal((await update({planId: 'plan-1', setup: null}, {title: 'Renamed'})).kind, 'app_event');
    await assert.rejects(update({setup: {steps: 'ai'}}, {title: 'Renamed'}), /agentId is required/);
});

test('a pause alone needs no agent or mailbox access, and cannot overwrite a newer mail filter', async () => {
    const trigger = { provider: 'gmail', event: 'mail.new', filter: { from: 'old@example.com' } };
    const existing = { id: 'm', userId: 'owner', triggerKind: 'app_event', trigger, isActive: true, agentId: 'gone' };
    const resolveAgentId = async () => { throw new Error('Agent no longer available'); };
    const update = body => planTriggerUpdate({ existing, body, userId: 'owner', resolvedAgentId: undefined, session: {}, resolveAgentId });
    const paused = await update({ isActive: false });
    assert.deepEqual(paused.patch, { isActive: false, inactiveReason: 'owner' });
    assert.equal(paused.syncs, true);
    await assert.rejects(update({ isActive: false, trigger }), /Agent no longer available/);
    existing.isActive = false;
    await assert.rejects(update({ isActive: true }), /Agent no longer available/);
});

const updateOf = (existing, body, resolvedAgentId = undefined) => planTriggerUpdate({existing: {id: 'c', userId: 'owner', triggerKind: 'schedule', isActive: false, ...existing}, body, userId: 'owner', resolvedAgentId, session: {}, resolveAgentId: async () => null});
const AHEAD = new Date(Date.now() + 86_400_000).toISOString();
const PAST = new Date(Date.now() - 86_400_000).toISOString();

test('a quick resume only applies to the pause the owner saw, including before the server read', async () => {
    const body = { isActive: true, resumeFrom: 'owner' };
    for (const inactiveReason of ['review', 'budget', 'sign_in', 'choose_time', 'ended', null]) {
        await assert.rejects(updateOf({ inactiveReason, nextRunAt: AHEAD }, body), { code: 'cowork_pause_changed' });
    }
    const plan = await updateOf({ inactiveReason: 'owner', nextRunAt: AHEAD }, body);
    assert.equal(plan.patch.isActive, true);
    assert.equal(plan.patch.resumeFrom, undefined);
});

test('a direct resume cannot release a review or a task whose fixed steps have not been approved', async () => {
    for (const hold of [{ inactiveReason: 'review' }, { setup: { steps: 'wanted' } }, { setup: { steps: 'failed' } }]) {
        await assert.rejects(updateOf({ ...hold, nextRunAt: AHEAD }, { isActive: true }), { code: 'cowork_waits_for_steps' });
        await assert.rejects(updateOf(hold, { isActive: true, nextRunAt: AHEAD }), { code: 'cowork_waits_for_steps' });
    }
    await assert.rejects(updateOf({ inactiveReason: 'choose_time' }, { isActive: true }), { code: 'cowork_time_passed' });
    assert.equal((await updateOf({ inactiveReason: 'owner', nextRunAt: AHEAD }, { isActive: true })).patch.isActive, true);
});

test('a new time on a one-off that is over switches it on again; a pause its owner chose stays', async () => {
    assert.equal((await updateOf({inactiveReason: 'ended'}, {nextRunAt: AHEAD})).patch.isActive, true);
    assert.equal((await updateOf({inactiveReason: 'owner'}, {nextRunAt: AHEAD})).patch.isActive, undefined);
});

test('resuming through a save never runs a moment that passed', async () => {
    await assert.rejects(updateOf({nextRunAt: PAST}, {isActive: true}), {code: 'cowork_time_passed'});
    assert.equal((await updateOf({nextRunAt: PAST}, {isActive: true, nextRunAt: AHEAD})).patch.isActive, true);
    assert.equal((await updateOf({isActive: true, nextRunAt: PAST}, {isActive: false})).patch.isActive, false);
});

test('resuming through a save what already ran is refused; with a new time it goes on', async () => {
    const ran = {inactiveReason: 'owner', nextRunAt: PAST, lastRunAt: new Date().toISOString()};
    await assert.rejects(updateOf(ran, {isActive: true}), {code: 'cowork_time_passed', message: /ran already/});
    assert.equal((await updateOf(ran, {isActive: true, nextRunAt: AHEAD})).patch.isActive, true);
});

test('only pausing it says that its owner did; a save that leaves it off keeps why it is', async () => {
    assert.equal((await updateOf({isActive: true, nextRunAt: AHEAD}, {isActive: false})).patch.inactiveReason, 'owner');
    assert.equal((await updateOf({inactiveReason: 'review', nextRunAt: AHEAD}, {isActive: false})).patch.inactiveReason, 'review');
});

test('the agent stays on a task that starts on an event and has no steps', async () => {
    await assert.rejects(updateOf({triggerKind: 'webhook', agentId: 'a1'}, {agentId: null}, null), {code: 'cowork_needs_steps'});
    assert.equal((await updateOf({triggerKind: 'webhook', agentId: 'a1', planId: 'p1'}, {agentId: null}, null)).kind, 'webhook');
});
