// @typecheck
/**
 * An event or a mail claims its row before the run starts. When the item cannot carry that event out any more (its
 * plan was taken off between the claim and the run), the run closes the claimed row itself instead of leaving it open
 * for the reaper.
 *
 * Run: node --test core/aiTaskRunner.eventTrigger.test.js
 */

process.env.NODE_ENV = 'test';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { executeTask } = require('./aiTaskRunner');

function fakeStore() {
    /** @type {Array<{ op: string, args: unknown[] }>} */
    const calls = [];
    const rec = (/** @type {string} */ op) => async (/** @type {unknown[]} */ ...args) => { calls.push({ op, args }); return null; };
    return {
        calls,
        store: /** @type {any} */ ({
            getApprovedPlan: async () => null, // taken off since the claim
            markRunning: rec('markRunning'), markCompleted: rec('markCompleted'), markError: rec('markError'),
            advanceSchedule: rec('advanceSchedule'), updateTask: rec('updateTask'),
        }),
    };
}

const task = /** @type {any} */ ({ id: 'cw-1', userId: 'u1', title: 'Inbox', planId: 'p-1', agentId: null, prompt: 'Sort the mail.', repeatInterval: null, daysOfWeek: null });

test('a plan event whose plan was taken off closes the row it claimed, and claims nothing else', async () => {
    const { calls, store } = fakeStore();
    await executeTask({ ...task, planId: null }, { store, trigger: /** @type {any} */ ({ runId: 'run-ev', plan: true, payload: { start: 'webhook' } }) });
    assert.deepEqual(calls.map((c) => c.op), ['markError']);
    const [id, , close] = /** @type {[string, unknown, { runId: string, outcome: { kind: string } }]} */ (calls[0].args);
    assert.equal(id, 'cw-1');
    assert.equal(close.runId, 'run-ev');
    assert.equal(close.outcome.kind, 'plan_refused');
});

test('the same when the approved plan is gone though the item still names it, also for an item with an agent', async () => {
    const { calls, store } = fakeStore();
    await executeTask({ ...task, agentId: 'a-1' }, { store, trigger: /** @type {any} */ ({ runId: 'run-mail', plan: true, payload: { start: 'app_event' } }) });
    assert.deepEqual(calls.map((c) => c.op), ['markError']);
    assert.equal(/** @type {{ runId: string }} */ (calls[0].args[2]).runId, 'run-mail');
    assert.match(String(calls[0].args[1]), /plan/i, 'closed for its plan, not as a failed agent run');
});
