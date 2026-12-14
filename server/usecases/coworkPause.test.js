// @typecheck
/**
 * Pausing and resuming (./coworkPause.mts): a moment that passed during a pause is never run by resuming, a new moment
 * wakes a task its own end switched off and no other, and an approval puts a task that waited for its owner's look on.
 *
 * Run: cd server && node --test usecases/coworkPause.test.js
 */

'use strict';

const { test } = require('node:test');
const assert = require('node:assert');
const { resume, toggled, wakeOf, wakeForEvent, afterApproval } = require('./coworkPause.mts');

const NOW = new Date('2026-12-10T12:00:00.000Z');
const PAST = '2026-12-03T09:00:00.000Z';
const AHEAD = '2026-12-17T09:00:00.000Z';

function world() {
    const seen = /** @type {Array<[string, unknown]>} */ ([]);
    const deps = {
        store: {
            updateSchedule: async (/** @type {string} */ id, /** @type {object} */ u) => { seen.push(['update', u]); },
            moveToNextMoment: async (/** @type {string} */ id) => { seen.push(['move', id]); return AHEAD; },
        },
        now: () => NOW,
    };
    return { deps, seen };
}
const item = (/** @type {object} */ over = {}) => ({ id: 's1', isActive: false, inactiveReason: 'owner', triggerKind: 'schedule', nextRunAt: PAST, ...over });

test('a repeating task comes back on its next moment, and only then is on', async () => {
    const { deps, seen } = world();
    assert.deepStrictEqual(await resume(item({ repeatInterval: 'weekly' }), deps), { isActive: true });
    assert.deepStrictEqual(seen, [['move', 's1'], ['update', { isActive: true }]]);
});

test('a one-off whose time passed while it was paused is refused, with a code and what to do', async () => {
    const { deps, seen } = world();
    await assert.rejects(resume(item(), deps), (/** @type {any} */ e) => e.status === 409 && e.code === 'cowork_time_passed' && /new time/.test(e.message));
    assert.deepStrictEqual(seen, []);
});

test('one that already ran is over: resuming it is refused, with what to do, and starts no second run', async () => {
    const { deps, seen } = world();
    for (const over of [{ lastRunAt: '2026-12-03T09:01:00.000Z' }, { lastRunAt: '2026-12-03T09:01:00.000Z', inactiveReason: null }, { inactiveReason: 'ended' }, { inactiveReason: 'ended', nextRunAt: AHEAD }]) {
        await assert.rejects(resume(item(over), deps), (/** @type {any} */ e) => e.status === 409 && e.code === 'cowork_time_passed' && /ran already/.test(e.message));
    }
    assert.deepStrictEqual(seen, []);
});

test('the manual toggle never turns a review hold into approval', async () => {
    const { deps, seen } = world();
    await assert.rejects(toggled(item({ inactiveReason: 'review', nextRunAt: AHEAD }), deps), { code: 'cowork_waits_for_steps' });
    await assert.rejects(toggled(item({ inactiveReason: 'choose_time' }), deps), { code: 'cowork_time_passed' });
    assert.deepStrictEqual(seen, []);
});

test('a concurrent hold cannot be overwritten by a toggle, approval or time correction', async () => {
    const deps = { ...world().deps, store: { ...world().deps.store, updateSchedule: async () => false } };
    const conflict = { code: 'cowork_pause_changed' };
    await assert.rejects(toggled(item({ isActive: true }), deps), conflict);
    await assert.rejects(toggled(item({ nextRunAt: AHEAD }), deps), conflict);
    await assert.rejects(afterApproval(item({ inactiveReason: 'review', nextRunAt: AHEAD }), deps), conflict);
    await assert.rejects(afterApproval(item({ inactiveReason: 'review' }), deps), conflict);
});

test('only its owner\'s own pause is said to be theirs', async () => {
    const { deps, seen } = world();
    await toggled(item({ isActive: true, inactiveReason: null }), deps);
    assert.deepStrictEqual(seen, [['update', { isActive: false, inactiveReason: 'owner' }]]);
});

test('a moment still ahead, and a start on an event, just go on', async () => {
    for (const over of [{ nextRunAt: AHEAD }, { triggerKind: 'webhook', nextRunAt: PAST }, { triggerKind: 'app_event', nextRunAt: null }]) {
        const { deps, seen } = world();
        assert.deepStrictEqual(await resume(item(over), deps), { isActive: true });
        assert.deepStrictEqual(seen, [['update', { isActive: true }]]);
    }
});

test('a new moment switches a task on that its own end switched off, and keeps a pause its owner chose', () => {
    assert.deepStrictEqual(wakeOf(item({ inactiveReason: 'ended' }), AHEAD, NOW), { isActive: true });
    assert.deepStrictEqual(wakeOf(item({ inactiveReason: null, lastRunAt: '2026-12-03T09:01:00.000Z' }), AHEAD, NOW), { isActive: true }, 'an older one that never said why');
    assert.deepStrictEqual(wakeOf(item({ inactiveReason: 'owner' }), AHEAD, NOW), {});
    assert.deepStrictEqual(wakeOf(item({ inactiveReason: 'owner', lastRunAt: '2026-12-03T09:01:00.000Z' }), AHEAD, NOW), { isActive: true }, 'it ran: whatever its row says, it is over');
    assert.deepStrictEqual(wakeOf(item({ inactiveReason: 'budget', lastRunAt: '2026-12-03T09:01:00.000Z' }), AHEAD, NOW), {});
    assert.deepStrictEqual(wakeOf(item({ inactiveReason: 'budget' }), AHEAD, NOW), {});
    assert.deepStrictEqual(wakeOf(item({ inactiveReason: 'ended' }), PAST, NOW), {}, 'a moment that is gone wakes nothing');
    assert.deepStrictEqual(wakeOf(item({ isActive: true, inactiveReason: null }), AHEAD, NOW), {});
});

test('a task that waited for a moment is on with one, or once its steps are approved', () => {
    assert.deepStrictEqual(wakeOf(item({ inactiveReason: 'choose_time', planAutomationId: 'a', planId: 'p' }), AHEAD, NOW), { isActive: true });
    assert.deepStrictEqual(wakeOf(item({ inactiveReason: 'choose_time' }), AHEAD, NOW), { isActive: true }, 'no steps to approve');
    assert.deepStrictEqual(wakeOf(item({ inactiveReason: 'choose_time', planAutomationId: 'a' }), AHEAD, NOW), { inactiveReason: 'review' });
});

test('a new start on an event wakes one that was over', () => {
    assert.deepStrictEqual(wakeForEvent(item({ inactiveReason: 'ended' })), { isActive: true });
    assert.deepStrictEqual(wakeForEvent(item({ inactiveReason: 'owner' })), {});
});

test('the first approval puts a task on that was paused for its owner\'s look; a pause of their own stays, and no moment asks for one', async () => {
    const handed = world();
    assert.strictEqual(await afterApproval(item({ inactiveReason: 'review', nextRunAt: AHEAD }), handed.deps), 'on');
    assert.deepStrictEqual(handed.seen, [['update', { isActive: true }]]);
    assert.strictEqual(await afterApproval(item({ inactiveReason: 'owner' }), world().deps), 'paused');
    assert.strictEqual(await afterApproval(item({ inactiveReason: 'choose_time' }), world().deps), 'choose_time');
    const gone = world();
    assert.strictEqual(await afterApproval(item({ inactiveReason: 'review' }), gone.deps), 'choose_time', 'its one moment passed meanwhile');
    assert.deepStrictEqual(gone.seen, [['update', { inactiveReason: 'choose_time' }]]);
    assert.strictEqual(await afterApproval(item({ isActive: true, inactiveReason: null }), world().deps), 'on');
});
