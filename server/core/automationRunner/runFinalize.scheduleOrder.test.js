/**
 * A scheduled run moves its PRIMARY schedule forward before it lets go of the
 * running marker.
 *
 * claimDueAutomations takes every row with `next_run_at <= NOW()` whose
 * last_status is not 'running'. Releasing the marker (last_status = the run's
 * result) and only then sending the run notifications — an e-mail and a Talk
 * card, seconds on a slow relay — and writing the next next_run_at leaves the
 * row due AND free for that whole stretch, so the next tick of any instance
 * claims the same slot again: one schedule slot, two runs. The secondary
 * schedules and the primary slot now advance in the release itself.
 *
 * Run: cd server && node --test core/automationRunner/runFinalize.scheduleOrder.test.js
 */

const { test, after } = require('node:test');
const assert = require('node:assert');
const { installRunnerStoreStubs } = require('../automationRunner.testkit');

// The kit puts its in-memory store in place of stores/automationStore; this
// suite records what the runner writes to the automations and schedules rows.
const { storeStub } = installRunnerStoreStubs();
let ops = [];
Object.assign(storeStub, {
    advanceSchedule: async (id, patch) => { ops.push({ op: 'advanceSchedule', id, patch }); },
    releaseAutomation: async (id, token, patch) => { ops.push({ op: 'releaseAutomation', id, token, patch }); },
    updateAutomation: async (id, patch) => { ops.push({ op: 'updateAutomation', id, patch }); return true; },
    touchAutomationRunning: async () => true,
    getRunTokenMap: async () => ({}),
});

const { executeAutomation } = require('../automationRunner');

after(() => { setImmediate(() => process.exit(process.exitCode || 0)); });

const AUTOMATION = {
    id: 'a1', version: 1, title: 'nightly report', userId: 'u1', organizationId: null, isActive: true,
    runningInstanceId: 'schedule-1', nextRunAt: '2026-09-03T07:00:00.000Z',
    triggerType: 'schedule', scheduleCron: '0 7 * * *', scheduleTz: 'UTC',
    definition: {
        trigger: { id: 'trig', type: 'trigger', kind: 'schedule' },
        steps: [{ id: 's1', type: 'set', fields: { ok: { kind: 'literal', value: true } } }],
        edges: [{ from: 'trig', to: 's1' }],
    },
};

test('the primary schedule moves in the same write as status and release', async () => {
    ops = [];
    await executeAutomation({ ...AUTOMATION }, { triggerKind: 'schedule', markerClaimed: true, triggerPayload: { now: new Date().toISOString() } });

    assert.strictEqual(ops.length, 1);
    const [{ op, token, patch }] = ops;
    assert.strictEqual(op, 'releaseAutomation');
    assert.strictEqual(token, 'schedule-1');
    assert.strictEqual(patch.lastStatus, 'success');
    assert.strictEqual(patch.slot.scheduledFor, AUTOMATION.nextRunAt);
    assert.ok(new Date(patch.slot.nextRunAt).getTime() > Date.now());
});

test('a run through a secondary schedule still leaves the primary slot alone', async () => {
    ops = [];
    await executeAutomation({ ...AUTOMATION }, {
        triggerKind: 'schedule', markerClaimed: true, rootStepId: null, triggerPayload: { now: new Date().toISOString() },
        schedule: { id: 'sch_1', cron: '0 9 * * *', tz: 'UTC', scheduledFor: '2026-09-03T09:00:00.000Z' },
    });
    assert.strictEqual(ops.length, 1);
    assert.strictEqual(ops[0].op, 'releaseAutomation');
    assert.strictEqual(ops[0].patch.slot.id, 'sch_1');
    assert.strictEqual(ops[0].patch.slot.scheduledFor, '2026-09-03T09:00:00.000Z');
});

// Only the run that CONSUMED the primary slot moves it. The advance is
// "the next match after now", so for any other run it is at best a no-op and
// at worst skips a slot: a webhook run that is busy at 09:00 keeps the tick
// from claiming the 09:00 slot (the automation is running), and when it
// finished it used to write next_run_at = tomorrow 09:00 — today's scheduled
// run never happened.
const movedPrimary = () => ops.some(o => o.patch?.slot || o.patch?.nextRunAt);

test('a webhook run of an automation with a primary schedule leaves the schedule slot alone', async () => {
    ops = [];
    await executeAutomation({ ...AUTOMATION }, { triggerKind: 'webhook', triggerPayload: { order: 1 } });
    assert.ok(ops.some(o => o.op === 'releaseAutomation'), 'the run itself completed and released');
    assert.ok(!movedPrimary(), 'a run that did not come from the scheduler moved next_run_at past a slot that may still be due');
});

test('a retry or resume of a scheduled run (no scheduler claim) leaves the slot alone too', async () => {
    ops = [];
    await executeAutomation({ ...AUTOMATION }, { triggerKind: 'schedule', triggerPayload: { now: new Date().toISOString() } });
    assert.ok(!movedPrimary());
});
