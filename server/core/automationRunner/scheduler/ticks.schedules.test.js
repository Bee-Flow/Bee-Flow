/**
 * Additional schedule triggers ride the 60s schedule tick.
 *
 * processDueAutomations shares the available slots between primary and
 * additional schedules. A claimed additional row is
 * dispatched from ITS trigger node, with the schedule row in hand so the runner
 * advances that row and not the primary's next_run_at. A row whose owner lost
 * the capability is released and advanced, never run — and never left in the
 * past to re-qualify every tick.
 *
 * Same require.cache stub idiom as ticks.test.js.
 *
 * Run: node --test core/automationRunner/scheduler/ticks.schedules.test.js
 */

const { test, beforeEach } = require('node:test');
const assert = require('node:assert');

process.env.NODE_ENV = 'test';

function mock(relPath, exports) {
    const resolved = require.resolve(relPath);
    require.cache[resolved] = { id: resolved, filename: resolved, loaded: true, exports };
}

const calls = { exec: [], release: [], claim: [] };
let onExec = () => {};
let dueSchedules = [];
let duePrimary = [];
let capabilityOk = true;
const NEXT = new Date('2026-09-04T05:00:00.000Z');

mock('../../../stores/automationStore', {
    claimDueAutomations: async (token, n, deferred) => {
        calls.claim.push({ token, n, deferred, secondary: false });
        return duePrimary.splice(0, n).map(a => ({ ...a, runningInstanceId: token }));
    },
    claimDueSchedules: async (token, n, deferred) => {
        calls.claim.push({ token, n, deferred, secondary: true });
        return dueSchedules?.splice(0, n).map(({ automation, schedule }) =>
            ({ automation: { ...automation, runningInstanceId: token }, schedule }));
    },
    releaseAutomation: async (id, token, result) => { calls.release.push({ id, token, ...result }); },
    deleteExpiredFormSessions: async () => 0,
});
mock('../../../db', { pool: { connect: async () => ({ query: async () => ({ rows: [{ locked: false }] }), release() {} }) } });
mock('../engine', { INSTANCE_ID: 'runner-test' });
mock('../execution', { executeAutomation: async (a, opts) => { calls.exec.push({ id: a.id, token: a.runningInstanceId, ...opts }); await onExec(a); return {}; } });
mock('../cancellation', { ACTIVE_RUNS: new Map() });
// partsInTz stays real: the holiday check (schedule.skipHolidays) reads the
// slot's local date through it.
const { partsInTz } = require('../../scheduling/cron');
mock('../../scheduling/cron', { nextRunAt: () => NEXT, partsInTz });
mock('./reapers', {
    reapStuckAutomations: async () => {},
    reapOrphanFormUploads: async () => {},
    reapExpiredGeneratedFiles: async () => {},
    reapStuckTranscriptions: async () => {},
});
mock('../../integrations/integrationLogging', { flushEgressLogs: async () => {} });
mock('../../entitlements/entitlements', { hasCapability: async () => capabilityOk });
mock('../../../modules', { moduleGatedTick: (moduleId, fn) => fn });
// The owner's account row: a schedule only fires for an owner who still has
// an active account (null = the account is gone).
let ownerRow = { id: 'u1', status: 'active', organizationId: 'org-1' };
mock('../../../stores/userStore', { getUser: async () => { if (ownerRow instanceof Error) throw ownerRow; return ownerRow; } });

const ticks = require('./ticks');

beforeEach(() => {
    calls.exec.length = 0; calls.release.length = 0; calls.claim.length = 0;
    onExec = () => {}; duePrimary = [];
    dueSchedules = [];
    capabilityOk = true;
    ownerRow = { id: 'u1', status: 'active', organizationId: 'org-1' };
});

const AUTO = { id: 'auto-1', userId: 'u1', organizationId: 'org-1', title: 'Assistant' };
const ROW = { id: 'sch_1', automationId: 'auto-1', triggerStepId: 'trig_daily', cron: '0 7 * * 1-5', tz: 'Europe/Amsterdam', nextRunAt: '2026-09-03T05:00:00.000Z' };

test('a due additional schedule runs from its own trigger node with the schedule in hand', async () => {
    dueSchedules = [{ automation: AUTO, schedule: ROW }];
    await ticks.processDueAutomations();
    assert.strictEqual(calls.claim[0].secondary, false);
    assert.strictEqual(calls.exec.length, 1);
    const e = calls.exec[0];
    assert.strictEqual(e.id, 'auto-1');
    assert.strictEqual(e.triggerKind, 'schedule');
    assert.strictEqual(e.rootStepId, 'trig_daily');
    assert.deepStrictEqual(e.schedule, { id: 'sch_1', cron: '0 7 * * 1-5', tz: 'Europe/Amsterdam', scheduledFor: '2026-09-03T05:00:00.000Z' });
    assert.ok(typeof e.triggerPayload?.now === 'string', 'the advertised `now` field is real');
    assert.deepStrictEqual(calls.release, [], 'advancing after a run is the runner\'s job, not the tick\'s');
});

function assertSkipped(secondary) {
    assert.strictEqual(calls.release.length, 1);
    const [result] = calls.release;
    assert.strictEqual(result.id, 'auto-1');
    assert.strictEqual(result.token, calls.claim.find(c => c.secondary === secondary).token);
    assert.ok(result.token.startsWith('runner-test:'));
    assert.strictEqual(result.lastStatus, 'pending');
    assert.strictEqual(result.slot.skipped, true);
    assert.strictEqual(result.slot.id, secondary ? 'sch_1' : undefined);
    assert.deepStrictEqual(result.slot.nextRunAt, NEXT);
}

test('without the capability the row is released and advanced, never run', async () => {
    capabilityOk = false;
    dueSchedules = [{ automation: AUTO, schedule: ROW }];
    await ticks.processDueAutomations();
    assert.deepStrictEqual(calls.exec, []);
    assertSkipped(true);
});

test('a suspended owner\'s additional schedule is released and advanced, never run', async () => {
    ownerRow = { id: 'u1', status: 'suspended' };
    dueSchedules = [{ automation: AUTO, schedule: ROW }];
    await ticks.processDueAutomations();
    assert.deepStrictEqual(calls.exec, [], 'the owner\'s standing is gone, so the routine does not act');
    assertSkipped(true);
});

test('a PRIMARY schedule whose owner account is gone is released and moved on, not run', async () => {
    ownerRow = null;
    duePrimary = [{ ...AUTO, triggerType: 'schedule', scheduleCron: '0 7 * * 1-5', scheduleTz: 'Europe/Amsterdam', nextRunAt: '2026-04-28T05:00:00.000Z' }];
    await ticks.processDueAutomations();
    assert.deepStrictEqual(calls.exec, []);
    assertSkipped(false);
});

test('nothing due → nothing dispatched, and a claim error never breaks the tick', async () => {
    await ticks.processDueAutomations();
    assert.deepStrictEqual(calls.exec, []);
    dueSchedules = null;   // a store returning nothing usable
    await ticks.processDueAutomations();
    assert.deepStrictEqual(calls.exec, []);
});

test('a slot on a public holiday is skipped when the live schedule says so', async () => {
    const def = {
        trigger: { id: 'trig_main', kind: 'manual' },
        triggers: [{ id: 'trig_daily', kind: 'schedule', schedule: { cron: '0 7 * * 1-5', tz: 'Europe/Amsterdam', skipHolidays: true } }],
        steps: [], edges: [],
    };
    // 07:00 on Koningsdag 2026 in Amsterdam.
    dueSchedules = [{ automation: { ...AUTO, definition: def }, schedule: { ...ROW, nextRunAt: '2026-04-27T05:00:00.000Z' } }];
    await ticks.processDueAutomations();
    assert.strictEqual(calls.exec.length, 0, 'not run on a holiday');
    assertSkipped(true);
});

test('the same slot runs when the schedule does not skip holidays', async () => {
    const def = {
        trigger: { id: 'trig_main', kind: 'manual' },
        triggers: [{ id: 'trig_daily', kind: 'schedule', schedule: { cron: '0 7 * * 1-5', tz: 'Europe/Amsterdam' } }],
        steps: [], edges: [],
    };
    dueSchedules = [{ automation: { ...AUTO, definition: def }, schedule: { ...ROW, nextRunAt: '2026-04-27T05:00:00.000Z' } }];
    await ticks.processDueAutomations();
    assert.strictEqual(calls.exec.length, 1);
});

test('a PRIMARY schedule slot on a public holiday is released and moved on, not run', async () => {
    const def = { trigger: { id: 't1', kind: 'schedule', schedule: { cron: '0 7 * * 1-5', tz: 'Europe/Amsterdam', skipHolidays: true } }, steps: [], edges: [] };
    duePrimary = [{ ...AUTO, definition: def, triggerType: 'schedule', scheduleCron: '0 7 * * 1-5', scheduleTz: 'Europe/Amsterdam', nextRunAt: '2026-04-27T05:00:00.000Z' }];
    await ticks.processDueAutomations();
    assert.strictEqual(calls.exec.length, 0);
    assertSkipped(false);
});

test('a PRIMARY slot on an ordinary day runs as before', async () => {
    const def = { trigger: { id: 't1', kind: 'schedule', schedule: { cron: '0 7 * * 1-5', tz: 'Europe/Amsterdam', skipHolidays: true } }, steps: [], edges: [] };
    duePrimary = [{ ...AUTO, definition: def, triggerType: 'schedule', scheduleCron: '0 7 * * 1-5', scheduleTz: 'Europe/Amsterdam', nextRunAt: '2026-04-28T05:00:00.000Z' }];
    await ticks.processDueAutomations();
    assert.strictEqual(calls.exec.length, 1);
    assert.strictEqual(calls.exec[0].triggerKind, 'schedule');
});

const primaryRow = (n) => ({ id: `auto-${n}`, userId: 'u1', organizationId: 'org-1', triggerType: 'schedule', scheduleCron: '0 7 * * *', scheduleTz: 'UTC', nextRunAt: '2026-09-03T07:00:00.000Z', definition: {} });

test('a burst of 500 drains without pre-claiming, with capacity shared across triggers', async () => {
    duePrimary = Array.from({ length: 480 }, (_, i) => primaryRow(i));
    dueSchedules = Array.from({ length: 20 }, (_, i) => ({
        automation: primaryRow(480 + i), schedule: { ...ROW, id: `sch_${i}` },
    }));
    let running = 0;
    let peak = 0;
    onExec = async () => {
        peak = Math.max(peak, ++running);
        await new Promise(resolve => setImmediate(resolve));
        running -= 1;
    };
    await ticks.processDueAutomations();
    assert.strictEqual(peak, 5);
    assert.strictEqual(calls.exec.length, 500);
    assert.strictEqual(new Set(calls.exec.map(e => e.id)).size, 500);
    assert.ok(calls.exec.every(e => e.markerClaimed && e.token.startsWith('runner-test:')));
    assert.ok(calls.exec.slice(0, 10).some(e => e.schedule), 'secondary schedules must not starve');
    assert.ok(calls.claim.every(c => c.n > 0 && c.n <= 5));
    assert.strictEqual(new Set(calls.claim.map(c => c.token)).size, calls.claim.length);
});

test('one long execution cannot block later jobs or the next tick', async () => {
    const { promise, resolve } = Promise.withResolvers();
    onExec = a => a.id === 'auto-0' ? promise : undefined;
    duePrimary = Array.from({ length: 31 }, (_, i) => primaryRow(i));
    try {
        await ticks.processDueAutomations({ waitForRuns: false });
        assert.strictEqual(calls.exec.length, 31);
        duePrimary = [primaryRow(32)];
        await ticks.processDueAutomations({ waitForRuns: false });
        assert.strictEqual(calls.exec.at(-1).id, 'auto-32');
        assert.ok(calls.claim.at(-1).n <= 4);
    } finally { resolve(); }
    await ticks.processDueAutomations();
});

test('a transient owner lookup failure leaves the slot due, without retrying it in a loop', async () => {
    ownerRow = new Error('read unavailable');
    duePrimary = Array.from({ length: 5 }, (_, i) => primaryRow(i));
    await ticks.processDueAutomations();
    assert.strictEqual(calls.exec.length, 0);
    assert.strictEqual(calls.release.length, 5);
    assert.ok(calls.release.every(r => r.lastStatus === 'pending' && !r.slot));
    const retry = calls.claim.filter(c => !c.secondary)[1];
    assert.ok(retry.deferred.includes('auto-0'));
});

test('failure before run creation finishes only that slot and other jobs continue', async () => {
    duePrimary = [primaryRow(1), primaryRow(2)];
    onExec = a => { if (a.id === 'auto-1') throw new Error('failed to create run'); };
    await ticks.processDueAutomations();
    assert.deepStrictEqual(calls.exec.map(c => c.id), ['auto-1', 'auto-2']);
    assert.strictEqual(calls.release.length, 1);
    const [failed] = calls.release;
    assert.strictEqual(failed.lastStatus, 'error');
    assert.strictEqual(failed.token, calls.exec[0].token);
    assert.strictEqual(failed.id, 'auto-1');
    assert.deepStrictEqual(failed.slot.nextRunAt, NEXT);
});

test('a verification outage on the final owner check also leaves the slot due', async () => {
    duePrimary = [primaryRow(1)];
    onExec = () => { throw Object.assign(new Error('unavailable'), { code: 'automation_owner_unavailable' }); };
    await ticks.processDueAutomations();
    assert.strictEqual(calls.exec.length, 1);
    assert.strictEqual(calls.release.length, 1);
    assert.strictEqual(calls.release[0].lastStatus, 'pending');
    assert.strictEqual(calls.release[0].slot, undefined);
});

test('a late primary tick passes the original claimed UTC slot to the trigger', async () => {
    const primary = primaryRow(1);
    duePrimary = [primary];
    await ticks.processDueAutomations();
    assert.deepStrictEqual(calls.exec[0].schedule, { cron: primary.scheduleCron, tz: primary.scheduleTz, scheduledFor: primary.nextRunAt });
    assert.strictEqual(calls.exec[0].markerClaimed, true);
});
