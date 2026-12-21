// @typecheck
/**
 * The run history lists JOURNEYS, not run rows, against a real Postgres (the
 * boot ladder's schema on PGlite, testUtils/pgliteTemplate.js ladderPglite,
 * behind db.js's pool).
 *
 * An automation that pauses on a form is continued by a child run, so one
 * visitor answering three questions produced four rows, three of which said
 * nothing but "Resumed from the form — see child run …". `root_run_id` names
 * the journey they belong to; the list shows its head and reads the outcome
 * off whichever leg ran LAST. Get that overlay wrong and a half-answered form
 * reports "Finished", because the head row genuinely IS successful: it
 * succeeded at handing off.
 *
 * Run: cd server && node --test stores/automationStore.journey.test.js
 */

'use strict';

const test = require('node:test');
const assert = require('node:assert');

const { usePglitePool } = require('../testUtils/pglitePool');
const { ladderPglite } = require('../testUtils/pgliteTemplate');

const { pg, close } = usePglitePool(ladderPglite());
const store = require('./automationStore');

test.before(async () => {
    await pg.query(`INSERT INTO automations (id, user_id, title, definition_json) VALUES ('a1', 'u1', 'SEO-blogschrijver', '{}'), ('a2', 'u1', 'Legacy', '{}')`);
});
test.after(close);
test.beforeEach(() => pg.exec('DELETE FROM automation_runs'));

/** @param {Record<string, unknown>} row */
async function run(row) {
    const r = { automation_id: 'a1', version: 1, user_id: 'u1', trigger_kind: 'form', mode: 'live', ...row };
    const cols = Object.keys(r);
    await pg.query(`INSERT INTO automation_runs (${cols.join(', ')}) VALUES (${cols.map((_, i) => `$${i + 1}`).join(', ')})`, Object.values(r));
}

/** A three-leg form journey: the head handed off, the last leg waits on the visitor or is done. */
async function journey(lastLeg = {}) {
    await run({ id: 'head', root_run_id: 'head', status: 'success', summary: 'Resumed from the form — see child run leg2',
        started_at: '2026-08-18T14:37:50.150Z', finished_at: '2026-08-18T14:38:31.987Z', duration_ms: 41 });
    await run({ id: 'leg2', root_run_id: 'head', status: 'success', summary: 'Resumed from the form — see child run leg3',
        started_at: '2026-08-18T14:39:00Z', finished_at: '2026-08-18T14:39:01Z', duration_ms: 30 });
    await run({ id: 'leg3', root_run_id: 'head', status: 'awaiting_form', summary: null, started_at: '2026-08-18T14:40:00Z', ...lastLeg });
}

test('the list uses the recorded duration of a single run, like the detail view', async () => {
    await run({ id: 'solo', status: 'success', started_at: '2026-08-18T10:00:00.001Z', finished_at: '2026-08-18T10:00:00.066Z', duration_ms: 91 });
    const { runs } = await store.listRunsForUser('u1', {});
    assert.strictEqual(runs[0].durationMs, 91);
    assert.strictEqual(runs[0].durationMs, (await store.getRun('solo')).durationMs);
});

test('a continued run shows the current page and deadline and ignores rows of other automations', async () => {
    const deadline = '2026-08-20T16:00:00.000Z';
    await journey({ awaiting_step_id: 'second', awaiting_step_expires_at: deadline });
    await run({ id: 'foreign', automation_id: 'a2', root_run_id: 'head', status: 'success', started_at: deadline, summary: 'unrelated' });
    const { runs } = await store.listRunsForUser('u1', { automationId: 'a1' });
    assert.strictEqual(runs[0].journeyRunId, 'leg3');
    assert.strictEqual(runs[0].awaitingStepId, 'second');
    assert.strictEqual(runs[0].awaitingStepExpiresAt, deadline);
    assert.strictEqual((await store.getLatestRunInChain('head')).id, 'leg3');
    assert.deepStrictEqual((await store.getRunsInChain('leg2')).map(r => r.id), ['head', 'leg2', 'leg3']);
    assert.strictEqual(runs[0].status, 'awaiting_form');
});

test('the answering leg supersedes the previous step even when it had more attempts', async () => {
    await journey({ status: 'success' });
    await run({ id: 'alien', user_id: 'another-owner', root_run_id: 'head', status: 'success', started_at: '2026-08-18T15:00:00Z' });
    for (const [runId, attempts, status] of [['head', 1, 'error'], ['head', 2, 'awaiting_form'], ['leg2', 1, 'success'], ['alien', 1, 'error']]) {
        await store.recordRunStep({ runId, stepId: 'page', stepType: 'form_page', attempts, status, startedAt: new Date() });
    }
    const steps = await store.getRunStepsForChain('head');
    assert.strictEqual(steps.length, 1);
    assert.strictEqual(steps[0].status, 'success');
    const grouped = await store.getJourneyStepStatuses(['head']);
    assert.deepStrictEqual(grouped.get('head').map(r => r.status), ['success']);
});

test('resumption walks only the actual parents, beyond 50 pages, and stops at the ownership boundary', async () => {
    await run({ id: 'foreign', user_id: 'another', status: 'success' });
    await pg.query(`INSERT INTO automation_runs (id, parent_run_id, automation_id, version, user_id, trigger_kind, status)
        SELECT 'page' || n, CASE WHEN n = 1 THEN 'foreign' ELSE 'page' || (n - 1) END, 'a1', 1, 'u1', 'form', 'success'
        FROM generate_series(1, 65) n`);
    const rows = await store.getRunAncestry('page65');
    assert.strictEqual(rows.length, 65);
    assert.ok(rows.every(row => row.userId === 'u1'));
    const retry = await store.getRunAncestry('page65', 'page64');
    assert.deepEqual(retry.map(r => r.id).sort(), ['page64', 'page65']);
    await pg.query("UPDATE automation_runs SET parent_run_id = 'page65' WHERE id = 'page1'");
    assert.strictEqual((await store.getRunAncestry('page65')).length, 65);
});

test('one journey lists as one row: the head, reporting the last leg', async () => {
    await journey();
    const { runs } = await store.listRunsForUser('u1', { automationId: 'a1' });
    assert.strictEqual(runs.length, 1, 'continuations are folded away');
    const [row] = runs;
    assert.strictEqual(row.id, 'head', 'the row IS the head: links and detail open the journey');
    assert.strictEqual(row.status, 'awaiting_form', 'still waiting on the visitor');
    assert.strictEqual(row.journeyRunId, 'leg3', 'and this is the leg an action must address');
    assert.strictEqual(row.summary, null, 'the handoff note is never what a person reads');
});

test("a journey still going reports no duration rather than the head leg's", async () => {
    await journey();
    const { runs } = await store.listRunsForUser('u1', {});
    assert.strictEqual(runs[0].durationMs, null, 'the table shows "…", not 41ms for a 4-minute journey');
    assert.strictEqual(runs[0].finishedAt, null);
});

test("a finished journey reports the last leg's outcome and duration as a number", async () => {
    await journey({ status: 'success', finished_at: '2026-08-18T14:41:16.960Z', summary: '**Trigger:** On trigger (form).', duration_ms: 206810 });
    const { runs } = await store.listRunsForUser('u1', {});
    assert.strictEqual(runs[0].status, 'success');
    assert.strictEqual(runs[0].durationMs, 206810);
    assert.match(runs[0].summary, /On trigger \(form\)/);
});

test("the list orders journeys by the head's start, newest first, whatever a later leg did", async () => {
    await journey({ started_at: '2026-08-20T00:00:00Z' });
    await run({ id: 'other', root_run_id: 'other', status: 'success', started_at: '2026-08-19T00:00:00Z', finished_at: '2026-08-19T00:00:01Z' });
    const { runs } = await store.listRunsForUser('u1', {});
    assert.deepStrictEqual(runs.map((r) => r.id), ['other', 'head'], 'a journey never moves in the list because a later leg ran');
});

test('a row written before the column existed is its own journey', async () => {
    // Legacy rows carry root_run_id NULL and must keep listing exactly as they did.
    await run({ id: 'legacy', automation_id: 'a2', root_run_id: null, status: 'error', summary: 'Failed: boom', started_at: '2026-08-01T00:00:00Z' });
    const { runs } = await store.listRunsForUser('u1', {});
    assert.strictEqual(runs.length, 1);
    assert.strictEqual(runs[0].rootRunId, 'legacy', 'it roots itself');
    assert.strictEqual(runs[0].status, 'error');
});

test('the facet counts are taken from the journey status too', async () => {
    await journey();
    const facets = await store.getRunFacetsForUser('u1', {});
    assert.strictEqual(facets.status.awaiting_form, 1, 'chips that counted head statuses would disagree with the rows they filter');
    assert.ok(!facets.status.success, 'neither the head nor the middle leg counts as a finished run');
});

test('a resumed step stays last even when it reuses an attempt number from an earlier leg', async () => {
    await journey({ status: 'success' });
    await pg.query(`INSERT INTO automation_run_steps (run_id, step_id, step_type, attempts, status, started_at) VALUES
        ('head', 'check', 'ai', 1, 'error', '2026-08-18T14:37:51Z'),
        ('head', 'check', 'ai', 2, 'error', '2026-08-18T14:37:52Z'),
        ('leg3', 'check', 'ai', 1, 'success', '2026-08-18T14:40:01Z')`);
    const steps = await store.getRunStepsForChain('head');
    assert.deepStrictEqual(steps.map(s => [s.runId, s.attempts, s.status]), [
        ['head', 2, 'error'],
        ['leg3', 1, 'success'],
    ]);
});
