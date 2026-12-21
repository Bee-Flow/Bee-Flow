// @typecheck strict
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { usePglitePool } = require('../../testUtils/pglitePool');
const { ladderPglite } = require('../../testUtils/pgliteTemplate');
const { pg, close } = usePglitePool(ladderPglite());
const store = require('../automationStore');

const scope = { user: { userId: 'owner' } };
const dates = { from: '2026-03-01', through: '2026-03-07' };

before(async () => {
    await store.initDB();
    await pg.exec(`
        INSERT INTO users (id, username, "organizationId") VALUES ('person','person','org');
        INSERT INTO automations (id, user_id, title, definition_json, organization_id) VALUES
            ('mine','owner','Invoices','{}','org'), ('legacy','person','Inbox','{}',NULL),
            ('elsewhere','other','Other','{}','outside'), ('trash','owner','Removed','{}','org');
        UPDATE automations SET deleted_at = NOW() WHERE id = 'trash';
        INSERT INTO automation_runs
            (id, automation_id, user_id, version, trigger_kind, mode, is_test, status, root_run_id, started_at, duration_ms) VALUES
            ('prior','mine','owner',1,'manual','live',FALSE,'success',NULL,'2026-02-22T00:00:00Z',3000),
            ('head','mine','owner',1,'form','live',FALSE,'success','head','2026-03-01T00:00:00Z',500),
            ('resume','mine','owner',1,'form','live',FALSE,'success','head','2026-03-01T01:00:00Z',1500),
            ('failed','mine','owner',1,'form','live',FALSE,'error',NULL,'2026-03-01T05:30:00Z',4000),
            ('failed2','mine','owner',1,'form','live',FALSE,'error',NULL,'2026-03-01T06:30:00Z',NULL),
            ('pending','mine','owner',1,'manual','live',FALSE,'awaiting_approval',NULL,'2026-03-07T23:59:59Z',30),
            ('timer','mine','owner',1,'manual','live',FALSE,'awaiting_time',NULL,'2026-03-06',150),
            ('old','mine','owner',1,'manual','live',FALSE,'queued',NULL,'2026-02-01',NULL),
            ('second','mine','owner',1,'manual','live',FALSE,'queued',NULL,'2026-03-05',NULL),
            ('after','mine','owner',1,'manual','live',FALSE,'success',NULL,'2026-03-08T00:00:00Z',8000),
            ('trial','mine','owner',1,'manual','live',TRUE,'success',NULL,'2026-03-02',10),
            ('step','mine','owner',1,'manual_step','live',FALSE,'success',NULL,'2026-03-02',20),
            ('profile','mine','owner',1,'manual','live',FALSE,'success',NULL,'2026-03-02',20),
            ('dry','mine','owner',1,'manual','dry_run',FALSE,'error',NULL,'2026-03-02',30),
            ('org','legacy','person',1,'manual','live',FALSE,'queued',NULL,'2026-03-03',NULL),
            ('out','elsewhere','other',1,'manual','live',FALSE,'queued',NULL,'2026-03-03',NULL),
            ('gone','trash','owner',1,'manual','live',FALSE,'queued',NULL,'2026-03-03',NULL);
        UPDATE automation_runs SET run_profile = '{"kind":"test"}' WHERE id = 'profile';
        UPDATE automation_runs SET created_at = started_at, error = 'private failure', trigger_payload = '{"value":"private input"}';
        UPDATE automation_runs SET created_at = started_at - interval '1 second' WHERE id = 'head';
        UPDATE automation_runs SET created_at = started_at - interval '5 seconds' WHERE id = 'resume';
        INSERT INTO automation_run_steps (run_id, step_id, step_type, attempts, status, error) VALUES
            ('failed','a','action',1,'error','private diagnosis'), ('failed','a','action',2,'success',NULL),
            ('failed','send','action',1,'error','private diagnosis'), ('failed2','send','action',1,'error','private diagnosis');
    `);
});
after(close);

test('one finished journey, one combined duration, no hour between form pages and no failed retry counted twice', async () => {
    const { rows, previousFrom } = await store.getRunTrends(scope, { ...dates, mode: 'live' });
    assert.equal(previousFrom, '2026-02-22');
    assert.equal(rows.length, 1);
    assert.deepEqual(rows[0].current, {
        total: 6, completed: 3, failed: 2, partial: 0, waitingForPeople: 1, waitingForEvent: 1,
        averageMs: 3000, averageElapsedMs: null, timed: 2, queueP95Ms: 6000, failureStepId: 'send', failureStepCount: 2,
    });
    assert.equal(rows[0].previous.averageMs, 3000);
    assert.equal(rows[0].queued, 2);
    assert.equal(new Date(rows[0].oldestQueuedAt).toISOString(), '2026-02-01T00:00:00.000Z');
    assert.doesNotMatch(JSON.stringify(rows), /private/);
});

test('dry, live test and builder step runs are separate from live usage', async () => {
    const { rows } = await store.getRunTrends(scope, { ...dates, mode: 'tests' });
    assert.equal(rows[0].current.total, 4);
    assert.equal(rows[0].current.averageMs, 20);
    assert.equal(rows[0].current.failed, 1);
    assert.equal(rows[0].queued, 0);
    assert.equal(rows[0].previous, null);
});

test('the org uses the log visibility rules for both periods and for the live queue', async () => {
    const read = (/** @type {string} */ orgId) => store.getRunTrends({ org: { orgId } }, { ...dates, mode: 'live' });
    const { rows } = await read('org');
    assert.deepEqual(rows.map(row => row.automationId), ['legacy', 'mine']);
    assert.equal(rows[0].queued, 1);
    assert.equal(rows[0].current.averageMs, null);
    assert.doesNotMatch(JSON.stringify(rows), /private|person|owner|elsewhere|trash/);
    assert.deepEqual((await read('')).rows, []);
});

test('processing, admission waits and elapsed time are distinct across a paused journey', async () => {
    await pg.exec(`
        INSERT INTO automations (id, user_id, title, definition_json) VALUES ('timing', 'timer-owner', 'Timing', '{}');
        INSERT INTO automation_runs
            (id, automation_id, user_id, version, trigger_kind, mode, is_test, status, root_run_id, created_at, started_at, finished_at, duration_ms) VALUES
            ('timing-head','timing','timer-owner',1,'manual','live',FALSE,'success','timing-head',
             '2026-03-01T10:00:00Z','2026-03-01T10:01:00Z','2026-03-01T11:01:00.010Z',60010),
            ('timing-resume','timing','timer-owner',1,'manual','live',FALSE,'success','timing-head',
             '2026-03-01T11:01:00.010Z','2026-03-01T11:01:00.010Z','2026-03-01T11:01:00.030Z',20);
    `);
    const { rows } = await store.getRunTrends({ user: { userId: 'timer-owner' } }, { ...dates, mode: 'live' });
    assert.equal(rows[0].current.averageMs, 30);
    assert.equal(rows[0].current.queueP95Ms, 60000);
    assert.equal(rows[0].current.averageElapsedMs, 3660030);
    // A replacement worker starts its own timer, after the original queue delay.
    await pg.exec("UPDATE automation_runs SET queue_attempt = 1, duration_ms = 10 WHERE id = 'timing-head'");
    const recovered = await store.getRunTrends({ user: { userId: 'timer-owner' } }, { ...dates, mode: 'live' });
    assert.equal(recovered.rows[0].current.averageMs, 30);
    assert.equal(recovered.rows[0].current.queueP95Ms, 60000);
});
