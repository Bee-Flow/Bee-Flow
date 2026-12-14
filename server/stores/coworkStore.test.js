/**
 * Cowork store — the two things that are genuinely new here.
 *
 * 1. The runner surface. `aiTaskRunner.executeTask` drives cowork by being
 *    handed this store instead of aiTaskStore, so any method it calls that is
 *    missing or misnamed here is a runtime crash inside a background job —
 *    the worst place to find out. Checked structurally, no DB needed.
 *
 * 2. Run history. markRunning/markCompleted/markError are the only writers,
 *    and the history is a side effect of them, so the round-trip is what
 *    matters: an attempt opens exactly one row, and finishing closes that same
 *    row with the outcome. Needs Postgres; skips cleanly when it is absent so
 *    a machine without a local DB doesn't false-fail.
 *
 * 3. Runs of one item that end, or open, at the same moment, in two sessions
 *    (PGlite has one): the item never says it runs while no run of it is open,
 *    nor stops saying so while one is (./coworkRunClose.mts, ./coworkRunLive.mts).
 *
 * Run: node --test stores/coworkStore.test.js
 */
const { test } = require('node:test');
const assert = require('node:assert');
const crypto = require('crypto');

const coworkStore = require('./coworkStore');
const aiTaskStore = require('./aiTaskStore');
const { postgresSkipReason } = require('../testUtils/requirePostgres');

// ── 1. Structural: the injected-store contract ──────────────────────────

// Every method executeTask/executeAgentAutomation calls on its `store`.
const RUNNER_SURFACE = ['markRunning', 'markCompleted', 'markError', 'advanceSchedule', 'updateTask'];

test('cowork store implements the whole runner surface', () => {
    const missing = RUNNER_SURFACE.filter(m => typeof coworkStore[m] !== 'function');
    assert.deepStrictEqual(missing, [], `coworkStore is missing: ${missing.join(', ')}`);
});

test('aiTaskStore exposes the same surface — the two are interchangeable', () => {
    const missing = RUNNER_SURFACE.filter(m => typeof aiTaskStore[m] !== 'function');
    assert.deepStrictEqual(missing, [], `aiTaskStore is missing: ${missing.join(', ')}`);
});

test('the runner only calls methods that exist on both stores', () => {
    const fs = require('fs');
    const path = require('path');
    const src = fs.readFileSync(path.join(__dirname, '..', 'core', 'aiTaskRunner.js'), 'utf8');
    const called = new Set();
    const re = /\bstore\.([A-Za-z_$][\w$]*)\s*\(/g;
    let m;
    while ((m = re.exec(src))) called.add(m[1]);

    assert.ok(called.size > 0, 'expected the runner to call the injected store');
    const bad = [...called].filter(
        name => typeof coworkStore[name] !== 'function' || typeof aiTaskStore[name] !== 'function',
    );
    assert.deepStrictEqual(bad, [], `runner calls store.${bad.join('/')} which is not on both stores`);
});

// ── 2. Integration: one attempt → one closed history row ────────────────

// CommonJS — no top-level await, so the probe is a memoised promise resolved
// inside each test. Returns a skip reason, or null when Postgres is there.
let _probe = null;
function pgUnavailable() {
    if (!_probe) {
        _probe = coworkStore
            .getScheduleCount(`probe_${crypto.randomBytes(3).toString('hex')}`)
            .then(() => null)
            .catch(err => postgresSkipReason('coworkStore.test', err));
    }
    return _probe;
}

// Close the pool once a Postgres answered: its idle connections otherwise keep
// the process alive for the 30 s idle time-out after the last test.
test.after(async () => {
    if (_probe && (await _probe.catch(() => 'unavailable')) === null) await require('../db').pool.end().catch(() => {});
});

test('concurrent retries store one assignment per confirmation and owner', async (t) => {
    const skip = await pgUnavailable();
    if (skip) return t.skip(skip);
    const userId = `tu_${crypto.randomUUID()}`;
    const input = {
        userId, title: 'Friday', prompt: 'Prepare notes',
        nextRunAt: new Date(Date.now() + 86_400_000).toISOString(), repeatInterval: 'weekly',
    };
    const key = crypto.randomUUID();
    try {
        const writes = await Promise.all(Array.from({ length: 5 }, () => coworkStore.createSchedule(input, key)));
        assert.strictEqual(writes.filter(Boolean).length, 1);
        assert.strictEqual((await coworkStore.getSchedules(userId)).length, 1);
        assert.strictEqual(await coworkStore.getCreationId(userId + '-2', key), null);
        const other = await coworkStore.createSchedule({ ...input, userId: userId + '-2' }, key);
        assert.strictEqual(other.userId, userId + '-2');
        assert.strictEqual(await coworkStore.getCreationId(userId, key), writes.find(Boolean)?.id);
        assert.strictEqual(await coworkStore.getCreationId(userId + '-2', key), other.id);
        assert.ok(!JSON.stringify(other).includes(key));
    } finally {
        for (const owner of [userId, userId + '-2']) {
            for (const task of await coworkStore.getSchedules(owner)) await coworkStore.deleteSchedule(task.id);
        }
    }
});

test('resuming a pause from an earlier read cannot override a newer hold', async (t) => {
    const skip = await pgUnavailable();
    if (skip) return t.skip(skip);
    const item = await coworkStore.createSchedule({
        userId: `tu_${crypto.randomBytes(4).toString('hex')}`, title: 'Resume', prompt: 'Prepare notes',
        nextRunAt: new Date(Date.now() + 86_400_000).toISOString(), repeatInterval: 'daily',
    });
    try {
        await coworkStore.updateSchedule(item.id, { isActive: false });
        assert.strictEqual(await coworkStore.updateSchedule(item.id, { isActive: true }, 'unspecified'), true);
        await coworkStore.updateSchedule(item.id, { isActive: false, inactiveReason: 'owner' });
        assert.strictEqual(await coworkStore.updateSchedule(item.id, { isActive: true }, 'owner'), true);
        for (const inactiveReason of ['review', 'budget', 'sign_in', 'choose_time']) {
            await coworkStore.updateSchedule(item.id, { isActive: false, inactiveReason });
            assert.strictEqual(await coworkStore.updateSchedule(item.id, { isActive: true }, 'unspecified'), false);
            assert.strictEqual(await coworkStore.updateSchedule(item.id, { isActive: true, nextRunAt: new Date().toISOString() }, 'ended'), false);
            assert.strictEqual(await coworkStore.updateSchedule(item.id, { isActive: true }, 'owner'), false);
            assert.strictEqual(await coworkStore.updateSchedule(item.id, { isActive: true, nextRunAt: new Date().toISOString() }, 'owner'), false);
            assert.strictEqual(await coworkStore.updateSchedule(item.id, { isActive: false, inactiveReason: 'owner' }, 'active'), false);
            if (inactiveReason !== 'review') assert.strictEqual(await coworkStore.updateSchedule(item.id, { isActive: true }, 'review'), false);
            const kept = await coworkStore.getSchedule(item.id);
            assert.strictEqual(kept.isActive, false);
            assert.strictEqual(kept.inactiveReason, inactiveReason);
        }
    } finally {
        await coworkStore.deleteSchedule(item.id);
    }
});

test('a successful attempt opens and closes exactly one run row', async (t) => {
    const skip = await pgUnavailable();
    if (skip) return t.skip(skip);

    const userId = `tu_${crypto.randomBytes(4).toString('hex')}`;
    const schedule = await coworkStore.createSchedule({
        userId,
        title: 'history round-trip',
        prompt: 'do the thing',
        nextRunAt: new Date().toISOString(),
    });
    try {
        assert.strictEqual(await coworkStore.getRunCount(schedule.id), 0, 'starts with no history');

        await coworkStore.markRunning(schedule.id, { triggerKind: 'manual' });
        let runs = await coworkStore.listRuns(schedule.id);
        assert.strictEqual(runs.length, 1, 'markRunning opens one row');
        assert.strictEqual(runs[0].status, 'running');
        assert.strictEqual(runs[0].triggerKind, 'manual');
        assert.strictEqual(runs[0].finishedAt, null, 'an open run has no finish time');

        await coworkStore.markCompleted(schedule.id, 'the outcome');
        runs = await coworkStore.listRuns(schedule.id);
        assert.strictEqual(runs.length, 1, 'completing must not open a second row');
        assert.strictEqual(runs[0].status, 'success');
        assert.strictEqual(runs[0].result, 'the outcome');
        assert.ok(runs[0].finishedAt, 'a closed run has a finish time');
        assert.ok(runs[0].durationMs >= 0, 'duration is recorded');

        const after = await coworkStore.getSchedule(schedule.id);
        assert.strictEqual(after.lastStatus, 'success');
        assert.strictEqual(after.runCount, 1);
    } finally {
        await coworkStore.deleteSchedule(schedule.id);
    }
});

test('a failed attempt records the error, and history accumulates', async (t) => {
    const skip = await pgUnavailable();
    if (skip) return t.skip(skip);
    const userId = `tu_${crypto.randomBytes(4).toString('hex')}`;
    const schedule = await coworkStore.createSchedule({
        userId,
        title: 'failure history',
        prompt: 'do the thing',
        nextRunAt: new Date().toISOString(),
    });
    try {
        await coworkStore.markRunning(schedule.id);
        await coworkStore.markCompleted(schedule.id, 'first run fine');
        await coworkStore.markRunning(schedule.id);
        await coworkStore.markError(schedule.id, new Error('provider exploded'));

        const runs = await coworkStore.listRuns(schedule.id);
        assert.strictEqual(runs.length, 2, 'the earlier run is kept, not overwritten');
        // Newest first.
        assert.strictEqual(runs[0].status, 'error');
        assert.strictEqual(runs[0].error, 'provider exploded');
        assert.strictEqual(runs[1].status, 'success', 'the successful run survives the failure');
        assert.strictEqual(runs[1].result, 'first run fine');

        assert.strictEqual(await coworkStore.getRunCount(schedule.id), 2);
    } finally {
        await coworkStore.deleteSchedule(schedule.id);
    }
});

test('an expired integration keeps its own status, as in aiTaskStore', async (t) => {
    const skip = await pgUnavailable();
    if (skip) return t.skip(skip);
    const userId = `tu_${crypto.randomBytes(4).toString('hex')}`;
    const schedule = await coworkStore.createSchedule({
        userId,
        title: 'reauth status',
        prompt: 'do the thing',
        nextRunAt: new Date().toISOString(),
    });
    try {
        await coworkStore.markRunning(schedule.id);
        await coworkStore.markError(schedule.id, 'needs_reauth: token revoked');

        const [run] = await coworkStore.listRuns(schedule.id);
        assert.strictEqual(run.status, 'needs_reauth');
        const after = await coworkStore.getSchedule(schedule.id);
        assert.strictEqual(after.lastStatus, 'needs_reauth');
    } finally {
        await coworkStore.deleteSchedule(schedule.id);
    }
});

test('deleting a schedule takes its history with it', async (t) => {
    const skip = await pgUnavailable();
    if (skip) return t.skip(skip);
    const userId = `tu_${crypto.randomBytes(4).toString('hex')}`;
    const schedule = await coworkStore.createSchedule({
        userId,
        title: 'cascade',
        prompt: 'do the thing',
        nextRunAt: new Date().toISOString(),
    });
    await coworkStore.markRunning(schedule.id);
    await coworkStore.markCompleted(schedule.id, 'done');
    assert.strictEqual(await coworkStore.getRunCount(schedule.id), 1);

    await coworkStore.deleteSchedule(schedule.id);
    assert.strictEqual(await coworkStore.getRunCount(schedule.id), 0, 'runs cascade with the schedule');
    assert.strictEqual(await coworkStore.getSchedule(schedule.id), null);
});

test('retention deletes only closed runs outside the window, and is idempotent', async (t) => {
    const skip = await pgUnavailable();
    if (skip) return t.skip(skip);
    const { run } = require('../db');
    const userId = `tu_${crypto.randomBytes(4).toString('hex')}`;
    const schedule = await coworkStore.createSchedule({
        userId,
        title: 'retention window',
        prompt: 'do the thing',
        nextRunAt: new Date().toISOString(),
    });
    try {
        // Run 1: closed 100 days ago — outside every reasonable window.
        await coworkStore.markRunning(schedule.id);
        await coworkStore.markCompleted(schedule.id, 'ancient result');
        const [oldRun] = await coworkStore.listRuns(schedule.id);
        await run(
            `UPDATE cowork_runs
                SET started_at = NOW() - INTERVAL '100 days',
                    finished_at = NOW() - INTERVAL '100 days'
              WHERE id = $1`,
            [oldRun.id],
        );

        // Run 2: closed just now — inside the window.
        await coworkStore.markRunning(schedule.id);
        await coworkStore.markCompleted(schedule.id, 'fresh result');

        // Run 3: still open AND started long ago — the dangerous combination
        // (a wedged run is reapStaleRuns' problem, never retention's).
        await coworkStore.markRunning(schedule.id);
        const openRun = (await coworkStore.listRuns(schedule.id)).find(r => r.finishedAt === null);
        await run(
            `UPDATE cowork_runs SET started_at = NOW() - INTERVAL '100 days' WHERE id = $1`,
            [openRun.id],
        );

        const cutoff = new Date(Date.now() - 90 * 24 * 60 * 60_000).toISOString();
        assert.strictEqual(await coworkStore.deleteRunsOlderThan(cutoff), 1,
            'exactly the old, closed row goes');

        const left = await coworkStore.listRuns(schedule.id);
        assert.strictEqual(left.length, 2);
        assert.ok(left.some(r => r.result === 'fresh result'), 'the recent closed row survives');
        assert.ok(left.some(r => r.finishedAt === null), 'an open row survives however old it is');
        assert.ok(!left.some(r => r.result === 'ancient result'), 'the old closed row is gone');

        assert.strictEqual(await coworkStore.deleteRunsOlderThan(cutoff), 0,
            'a second sweep deletes nothing new — idempotent');
    } finally {
        await coworkStore.deleteSchedule(schedule.id);
    }
});

test('closing with no open run is a no-op, not a crash', async (t) => {
    const skip = await pgUnavailable();
    if (skip) return t.skip(skip);
    // Happens after a restart mid-run, or when a manual run races the tick.
    const userId = `tu_${crypto.randomBytes(4).toString('hex')}`;
    const schedule = await coworkStore.createSchedule({
        userId,
        title: 'no open run',
        prompt: 'do the thing',
        nextRunAt: new Date().toISOString(),
    });
    try {
        await coworkStore.markCompleted(schedule.id, 'orphan result');
        assert.strictEqual(await coworkStore.getRunCount(schedule.id), 0, 'no history row is invented');
        const after = await coworkStore.getSchedule(schedule.id);
        assert.strictEqual(after.lastStatus, 'success', 'the schedule state is still updated');
    } finally {
        await coworkStore.deleteSchedule(schedule.id);
    }
});

// ── 3. Two sessions: runs of one item that end, or open, at the same moment ──

/** Wait until `n` backends wait for a lock (bounded: a wait that never comes fails the test). @param {number} n */
async function lockWaiters(n) {
    const { pool } = require('../db');
    for (let i = 0; i < 250; i += 1) {
        const { rows } = await pool.query(`SELECT COUNT(*)::int AS n FROM pg_stat_activity WHERE datname = current_database() AND wait_event_type = 'Lock'`);
        if (rows[0].n >= n) return;
        await new Promise((resolve) => setTimeout(resolve, 20));
    }
    throw new Error(`fewer than ${n} sessions came to wait for a lock`);
}

/** An item with two open runs (two events of it run side by side). */
async function itemWithTwoRuns(title) {
    const { pool } = require('../db');
    const userId = `tu_${crypto.randomBytes(4).toString('hex')}`;
    const schedule = await coworkStore.createSchedule({ userId, title, prompt: 'do the thing', nextRunAt: new Date().toISOString() });
    const a = await coworkStore.markRunning(schedule.id, { triggerKind: 'manual' });
    const b = crypto.randomUUID();
    await pool.query(`INSERT INTO cowork_runs (id, schedule_id, user_id, status, trigger_kind) VALUES ($1, $2, $3, 'running', 'webhook')`, [b, schedule.id, userId]);
    return { schedule, a, b, userId };
}

test('two runs of one item that end at the same moment leave it saying how the last one went', async (t) => {
    const skip = await pgUnavailable();
    if (skip) return t.skip(skip);
    const { pool } = require('../db');
    const { schedule, a, b } = await itemWithTwoRuns('closing together');
    const holder = await pool.connect();
    try {
        // A third session holds the item, so both closes have closed their own row before either writes the item.
        await holder.query('BEGIN');
        await holder.query('SELECT id FROM cowork_schedules WHERE id = $1 FOR UPDATE', [schedule.id]);
        const closing = Promise.all([
            coworkStore.markCompleted(schedule.id, 'first', { runId: a }),
            coworkStore.markCompleted(schedule.id, 'second', { runId: b }),
        ]);
        await lockWaiters(2);
        await holder.query('COMMIT');
        assert.deepStrictEqual(await closing, [true, true]);

        const after = await coworkStore.getSchedule(schedule.id);
        assert.strictEqual(after.lastStatus, 'success', 'no run is open, so the item does not say it runs');
        assert.strictEqual(after.runCount, 2);
        assert.strictEqual((await coworkStore.listRuns(schedule.id)).filter((r) => r.finishedAt === null).length, 0);
    } finally {
        await holder.query('ROLLBACK').catch(() => {});
        holder.release();
        await coworkStore.deleteSchedule(schedule.id);
    }
});

test('a run that ends while another run of the item opens leaves the item running', async (t) => {
    const skip = await pgUnavailable();
    if (skip) return t.skip(skip);
    const { pool } = require('../db');
    const { schedule, a, b, userId } = await itemWithTwoRuns('closing while one opens');
    await pool.query('DELETE FROM cowork_runs WHERE id = $1', [b]);
    const opener = await pool.connect();
    try {
        // An event opens its run the way the claim does: the row and the item's 'running' in one statement.
        await opener.query('BEGIN');
        await opener.query(
            `WITH r AS (INSERT INTO cowork_runs (id, schedule_id, user_id, status, trigger_kind) VALUES ($1, $2, $3, 'running', 'webhook') RETURNING schedule_id)
             UPDATE cowork_schedules SET last_status = 'running' WHERE id IN (SELECT schedule_id FROM r)`,
            [b, schedule.id, userId],
        );
        const closing = coworkStore.markCompleted(schedule.id, 'done', { runId: a });
        await lockWaiters(1);
        await opener.query('COMMIT');
        assert.strictEqual(await closing, true);

        assert.strictEqual((await coworkStore.getSchedule(schedule.id)).lastStatus, 'running', 'the run that opened is still on the go');
    } finally {
        await opener.query('ROLLBACK').catch(() => {});
        opener.release();
        await coworkStore.deleteSchedule(schedule.id);
    }
});

test('a run that ends while the reaper closes a silent run of the item never leaves the item running', async (t) => {
    const skip = await pgUnavailable();
    if (skip) return t.skip(skip);
    const { pool } = require('../db');
    const { schedule, a, b } = await itemWithTwoRuns('closing beside the reaper');
    await pool.query(`UPDATE cowork_runs SET heartbeat_at = NOW() - INTERVAL '10 minutes' WHERE id = $1`, [b]);
    const holder = await pool.connect();
    try {
        // The reaper has read the silent run and waits to close it; meanwhile the other run ends, while that one is still open.
        await holder.query('BEGIN');
        await holder.query('SELECT id FROM cowork_runs WHERE id = $1 FOR UPDATE', [b]);
        const reaping = coworkStore.reapStaleRuns({});
        await lockWaiters(1);
        assert.strictEqual(await coworkStore.markCompleted(schedule.id, 'done', { runId: a }), true);
        assert.strictEqual((await coworkStore.getSchedule(schedule.id)).lastStatus, 'running', 'the silent run is still open');
        await holder.query('COMMIT');
        await reaping;

        assert.strictEqual((await coworkStore.listRuns(schedule.id)).filter((r) => r.finishedAt === null).length, 0);
        assert.strictEqual((await coworkStore.getSchedule(schedule.id)).lastStatus, 'error', 'the last run to end was the one that was cut off');
    } finally {
        await holder.query('ROLLBACK').catch(() => {});
        holder.release();
        await coworkStore.deleteSchedule(schedule.id);
    }
});

test('a saved request for approval survives an older empty level until the owner chooses a level', () => {
    const { rowToSchedule } = require('./coworkRows');
    const row = { is_active: true, setup_json: JSON.stringify({ askFirst: true }) };
    assert.strictEqual(rowToSchedule(row).independence, 'asks_before_sending');
    assert.strictEqual(rowToSchedule({ ...row, independence: 'asks_everything' }).independence, 'asks_everything');
    assert.strictEqual(rowToSchedule({ ...row, independence: 'on_its_own' }).independence, 'on_its_own');
    assert.strictEqual(rowToSchedule({ ...row, setup_json: null }).independence, null);
});
