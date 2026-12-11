// @typecheck
/**
 * What Cowork keeps of a person's work is sealed under their key (./coworkSeal.mts), on a real Postgres (PGlite) with
 * the real stores, policy and scope keys:
 *
 *   - an item's instructions and last result, and a run's answer, review, activity and context, are never in the
 *     tables in clear, and the store's readers hand them back as they were;
 *   - a follow-up of a review carries the context on its own row, sealed for that row;
 *   - the same for the prompt and last result of an ai_tasks row;
 *   - rows written in clear before are sealed by the boot conversion (./coworkSealConversion.mts), still read in the
 *     meantime, and a rerun changes nothing.
 *
 * Run: cd server && node --require ./testUtils/registerFeatures.js --test stores/cowork/coworkSeal.pg.test.js
 */

'use strict';

process.env.NODE_ENV = 'test';
process.env.MASTER_ENCRYPTION_KEY = 'cowork-seal-test-master-key-0123456789abcdef-xyz';

const { test, before, after } = require('node:test');
const assert = require('node:assert');
const { usePglitePool } = require('../../testUtils/pglitePool');

const { pg, close } = usePglitePool();
const userStore = require('../userStore');
const store = require('../coworkStore');
const aiTaskStore = require('../aiTaskStore');
const { convertCowork, remainingCowork } = require('./coworkSealConversion.mts');

const SECRET = 'salary-review-of-jansen';
const SEALED = /^e2\.ud:cora:/;
/** @type {string} */ let itemId;

before(async () => {
    await userStore.initDB();
    await userStore.createOrganization({ id: 'org-c', name: 'org-c' }, { autoGrantTrial: false });
    await userStore.createUser({ id: 'cora', username: 'cora', email: 'cora@cowork.test', passwordHash: 'x', role: 'user', organizationId: 'org-c', groups: [] });
    await pg.query(`UPDATE organizations SET encryption_tier = 'managed' WHERE id = 'org-c'`);
    await require('../scopeKeyStore.mts').initDB();
    await store.initDB();
    await aiTaskStore.initDB();
}, { timeout: 120_000 });
after(close);

/** @param {string} sql @param {unknown[]} params */
const one = async (sql, params) => (await pg.query(sql, params)).rows[0];

test('an item\'s instructions and a run\'s answer, review, activity and context are sealed, and read back', async () => {
    const item = await store.createSchedule({ userId: 'cora', title: 'Desk', prompt: `Summarise ${SECRET}`, repeatInterval: 'daily', nextRunAt: new Date(Date.now() + 86_400_000).toISOString(), agentId: 'agent-1' });
    itemId = /** @type {{ id: string }} */ (item).id;
    assert.match((await one('SELECT prompt FROM cowork_schedules WHERE id = $1', [itemId])).prompt, SEALED);
    assert.strictEqual((await store.getSchedule(itemId))?.prompt, `Summarise ${SECRET}`);

    await store.updateSchedule(itemId, { prompt: `Now ${SECRET}` });
    assert.match((await one('SELECT prompt FROM cowork_schedules WHERE id = $1', [itemId])).prompt, SEALED);
    assert.strictEqual((await store.getSchedules('cora'))[0]?.prompt, `Now ${SECRET}`);

    const runId = /** @type {string} */ (await store.markRunning(itemId));
    const review = { reason: `Is ${SECRET} right?`, question: 'Which one?', summary: `Read ${SECRET}` };
    const activity = { tools: [{ name: 'mail_read', app: 'mail', ok: 1, failed: 0, refused: 0 }], toolCalls: 1 };
    const context = { mail: { threadId: `t-${SECRET}` } };
    await store.markCompleted(itemId, `The answer: ${SECRET}`, { runId, review, activity, runContext: context, conversationId: 'conv-1' });

    const raw = await one('SELECT * FROM cowork_runs WHERE id = $1', [runId]);
    for (const col of ['result', 'review_reason', 'review_question', 'review_summary', 'activity_json', 'run_context_json']) {
        assert.match(String(raw[col]), SEALED, `${col} is sealed`);
    }
    assert.ok(!JSON.stringify(raw).includes(SECRET), 'nothing of the run in clear');
    assert.match((await one('SELECT last_result FROM cowork_schedules WHERE id = $1', [itemId])).last_result, SEALED);

    const [run] = await store.listRuns(itemId);
    assert.strictEqual(run?.result, `The answer: ${SECRET}`);
    assert.deepStrictEqual(run?.review, { ...review, resolution: null, resolvedBy: null, resolvedAt: null });
    assert.deepStrictEqual(run?.activity, activity);
    assert.deepStrictEqual((await store.getRunForReview(itemId, runId))?.runContext, context);
    assert.strictEqual((await store.getSchedule(itemId))?.lastResult, `The answer: ${SECRET}`);

    const res = await store.resolveReview({ scheduleId: itemId, runId, userId: 'cora', resolution: 'answered', followUp: true });
    const followUp = /** @type {string} */ (res?.followUpRunId);
    assert.match((await one('SELECT run_context_json FROM cowork_runs WHERE id = $1', [followUp])).run_context_json, SEALED);
    assert.deepStrictEqual((await store.getRunForReview(itemId, followUp))?.runContext, context, 'sealed for the follow-up\'s own row');
});

test('an ai_tasks row keeps its prompt and last result sealed', async () => {
    const task = await aiTaskStore.createTask({ userId: 'cora', title: 'Old task', prompt: `Check ${SECRET}`, repeatInterval: 'daily', nextRunAt: new Date().toISOString(), modelTier: null, timezone: null, toolsEnabled: null, agentId: null, daysOfWeek: null, timeOfDay: null });
    await aiTaskStore.markCompleted(task.id, `Checked ${SECRET}`);
    const raw = await one('SELECT prompt, last_result FROM ai_tasks WHERE id = $1', [task.id]);
    assert.match(raw.prompt, SEALED);
    assert.match(raw.last_result, SEALED);
    const back = await aiTaskStore.getTask(task.id);
    assert.strictEqual(back?.prompt, `Check ${SECRET}`);
    assert.strictEqual(back?.lastResult, `Checked ${SECRET}`);
});

test('rows written in clear before still read, and the boot conversion seals them once', async () => {
    await pg.query(`INSERT INTO cowork_schedules (id, user_id, title, prompt, last_result) VALUES ('old-item', 'cora', 'Old', $1, $2)`, [`Old ${SECRET}`, `Was ${SECRET}`]);
    await pg.query(`INSERT INTO cowork_runs (id, schedule_id, user_id, status, result, review_reason) VALUES ('old-run', 'old-item', 'cora', 'success', $1, $2)`, [`Did ${SECRET}`, 'Why']);
    assert.strictEqual((await store.getSchedule('old-item'))?.prompt, `Old ${SECRET}`, 'a row in clear reads as it is');
    assert.ok(await remainingCowork() >= 2);

    const out = await convertCowork();
    assert.strictEqual(out.failed, 0);
    assert.strictEqual(out.waiting, 0);
    assert.ok(out.converted >= 2);
    assert.strictEqual(out.remaining, 0);
    const item = await one('SELECT prompt, last_result FROM cowork_schedules WHERE id = $1', ['old-item']);
    assert.match(item.prompt, SEALED);
    assert.match(item.last_result, SEALED);
    const runRow = await one('SELECT result, review_reason FROM cowork_runs WHERE id = $1', ['old-run']);
    assert.match(runRow.result, SEALED);
    assert.match(runRow.review_reason, SEALED);
    assert.strictEqual((await store.getSchedule('old-item'))?.prompt, `Old ${SECRET}`);
    assert.strictEqual((await store.listRuns('old-item'))[0]?.result, `Did ${SECRET}`);

    assert.deepStrictEqual(await convertCowork(), { converted: 0, waiting: 0, failed: 0, remaining: 0 });
});
