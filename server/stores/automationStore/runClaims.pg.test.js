'use strict';

const { test, before, beforeEach, after } = require('node:test');
const assert = require('node:assert/strict');
const { pgliteDb } = require('../../testUtils/pgliteDb');
const { finishClaim } = require('./runClaims.mts');

const { pg, db } = pgliteDb();
const scheduledFor = '2026-12-01T09:00:00.000Z';
const nextRunAt = '2026-12-02T09:00:00.000Z';
const lastRunAt = '2026-12-01T09:00:03.000Z';
const slot = { scheduledFor, nextRunAt, cron: '0 9 * * *', tz: 'UTC' };
const success = { lastStatus: 'success', lastRunAt };

before(() => pg.exec(`
    CREATE TABLE automations (
        id text PRIMARY KEY, is_active boolean, deleted_at timestamptz, trigger_type text,
        schedule_cron text, schedule_tz text, next_run_at timestamptz, attempts integer,
        running_instance_id text, running_started_at timestamptz, last_status text,
        last_run_at timestamptz, updated_at timestamptz
    );
    CREATE TABLE automation_schedules (
        id text PRIMARY KEY, automation_id text, cron text, tz text,
        next_run_at timestamptz, last_status text, last_run_at timestamptz,
        claimed_at timestamptz, running_instance_id text, updated_at timestamptz
    )
`));
beforeEach(() => pg.exec(`
    TRUNCATE automations, automation_schedules;
    INSERT INTO automations VALUES ('a', TRUE, NULL, 'schedule', '0 9 * * *', 'UTC',
        '2026-12-01 09:00:00.000123+00', 3, 'job-2', NOW(), 'running');
    INSERT INTO automation_schedules VALUES ('s','a','0 9 * * *','UTC','${scheduledFor}', NULL,NULL,NOW(),'job-2');
`));
after(() => pg.close());

const read = async () => (await db.query('SELECT * FROM automations')).rows[0];
const extra = async () => (await db.query('SELECT * FROM automation_schedules')).rows[0];

test('late completions, including a previous run on the same worker, change nothing', async () => {
    const before = [await read(), await extra()];
    for (const move of [null, slot, { ...slot, id: 's' }]) {
        assert.equal(await finishClaim(db, 'a', 'job-1', { ...success, slot: move }), false);
    }
    assert.deepEqual([await read(), await extra()], before);
});

test('one fenced completion advances the slot at Date precision and resets the marker and attempts', async () => {
    assert.equal(await finishClaim(db, 'a', 'job-2', { ...success, slot }), true);
    const row = await read();
    assert.equal(row.next_run_at.toISOString(), nextRunAt);
    assert.equal(row.last_run_at.toISOString(), lastRunAt);
    assert.equal(row.last_status, 'success');
    assert.equal(row.attempts, 0);
    assert.equal(row.running_instance_id, null);
    assert.equal(row.running_started_at, null);
    assert.equal(await finishClaim(db, 'a', 'job-2', { lastStatus: 'error' }), false);
    assert.deepEqual(await read(), row);
});

test('a different published schedule survives an old run, including an impossible old cron', async () => {
    await pg.exec("UPDATE automations SET schedule_cron = '0 9 * * 1'");
    const original = await read();
    assert.equal(await finishClaim(db, 'a', 'job-2', { ...success, slot: { ...slot, nextRunAt: null, disable: true } }), false);
    const after = await read();
    assert.equal(after.is_active, true);
    assert.equal(after.last_status, 'success');
    assert.equal(after.running_instance_id, null);
    assert.deepEqual(after.next_run_at, original.next_run_at);
});

test('a secondary schedule consumes only its own slot', async () => {
    const original = await read();
    assert.equal(await finishClaim(db, 'a', 'job-2', { lastStatus: 'pending', slot: { ...slot, id: 's', skipped: true } }), true);
    const [main, child] = await Promise.all([read(), extra()]);
    assert.deepEqual(main.next_run_at, original.next_run_at);
    assert.equal(main.last_status, 'pending');
    assert.equal(main.attempts, 3);
    assert.equal(main.running_instance_id, null);
    assert.equal(child.next_run_at.toISOString(), nextRunAt);
    assert.equal(child.running_instance_id, null);
    assert.equal(child.last_status, 'skipped');
    assert.equal(child.last_run_at, null);
});

test('a rearmed secondary slot is preserved without stranding the main marker', async () => {
    await pg.exec("UPDATE automation_schedules SET next_run_at = '2026-12-08 09:00+00'");
    const before = await extra();
    assert.equal(await finishClaim(db, 'a', 'job-2', { ...success, slot: { ...slot, id: 's' } }), false);
    assert.equal((await read()).running_instance_id, null);
    assert.deepEqual(await extra(), before);
});

test('a manual failure preserves the due slot and retry count', async () => {
    const original = await read();
    assert.equal(await finishClaim(db, 'a', 'job-2', { lastStatus: 'error', lastRunAt }), true);
    const after = await read();
    assert.deepEqual(after.next_run_at, original.next_run_at);
    assert.equal(after.last_status, 'error');
    assert.equal(after.attempts, 3);
    assert.equal(after.last_run_at.toISOString(), lastRunAt);
    assert.equal(after.running_instance_id, null);
});
