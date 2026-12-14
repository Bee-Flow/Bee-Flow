/** Quiet ticks, expiry and exhaustion on the actual automation schema. */
'use strict';

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { usePglitePool } = require('../../../testUtils/pglitePool');
const { ladderPglite } = require('../../../testUtils/pgliteTemplate');
const { pg, close } = usePglitePool(ladderPglite());
const store = require('../../../stores/automationStore');
const { makeGiveUp } = require('./giveUp');
const { REAPER_MAX_ATTEMPTS } = require('../shared');
require('../../../automation/runnerPorts');

before(async () => {
    await require('../../../stores/userStore').initDB();
    await store.initDB();
    await pg.exec(`INSERT INTO automations (id, user_id, title, definition_json, trigger_type, next_run_at, is_active, is_draft)
        VALUES ('a', 'owner', 'Daily', '{}', 'schedule', NOW() - INTERVAL '1 hour', TRUE, FALSE)`);
});
after(close);

test('expiry and orphan recovery run when every automation marker is healthy', async () => {
    await pg.exec(`INSERT INTO automation_runs
        (id, automation_id, version, trigger_kind, user_id, status, started_at, awaiting_step_id, awaiting_step_expires_at)
        VALUES
        ('approval', 'a', 1, 'manual', 'owner', 'awaiting_approval', NOW(), 'ap', NOW() - INTERVAL '1 hour'),
        ('form', 'a', 1, 'manual', 'owner', 'awaiting_form', NOW(), 'page', NOW() - INTERVAL '1 hour'),
        ('waiting', 'a', 1, 'manual', 'owner', 'awaiting_form', NOW(), 'page', NOW() + INTERVAL '1 hour'),
        ('lost', 'a', 1, 'manual', 'owner', 'running', NOW() - INTERVAL '1 day', NULL, NULL)`);
    await require('./reapers').reapStuckAutomations();
    const { rows } = await pg.query('SELECT id, status, error_class FROM automation_runs ORDER BY id');
    assert.deepEqual(rows.map(r => [r.id, r.status, r.error_class]), [
        ['approval', 'error', 'ApprovalExpired'],
        ['form', 'error', 'FormExpired'],
        ['lost', 'error', 'RunnerDied'],
        ['waiting', 'awaiting_form', null],
    ]);
});

test('the last stale claim is paused before notification and cannot be reclaimed', async () => {
    await pg.query(`UPDATE automations SET last_status='running', running_instance_id='abandoned',
        running_started_at=NOW() - INTERVAL '1 day', attempts=$1 WHERE id='a'`, [REAPER_MAX_ATTEMPTS - 1]);
    const [row] = await store.reapStuckAutomations({ maxAttempts: REAPER_MAX_ATTEMPTS });
    assert.equal(row.lastStatus, 'error');
    assert.equal(row.isActive, false);
    assert.equal(row.attempts, 0, 'a deliberate reactivation starts with a fresh attempt budget');
    assert.deepEqual(await store.claimDueAutomations('other'), []);
    assert.deepEqual(await store.reapStuckAutomations({ maxAttempts: REAPER_MAX_ATTEMPTS }), []);
    const sent = [];
    const notify = makeGiveUp({ notificationStore: { createNotification: async n => sent.push(n) } });
    await notify(row);
    assert.equal(sent.length, 1);
    assert.equal(sent[0].userId, 'owner');
    assert.match(sent[0].message, /was paused/);
});

test('an unavailable notification channel cannot undo the pause', async () => {
    const notify = makeGiveUp({ notificationStore: { createNotification: async () => { throw new Error('offline'); } } });
    await notify({ id: 'a', userId: 'owner', title: 'Daily' });
    assert.deepEqual(await store.claimDueAutomations('other'), []);
});
