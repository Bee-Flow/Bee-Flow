'use strict';

/**
 * The app tests store against a REAL Postgres (PGlite, in-process), with the DDL and the one-time
 * copy the app ships, lifted out of ./schema.js rather than retyped.
 *
 * Run: cd server && node --test stores/studioApp/tests.pg.test.js
 */

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const { makeTestRunStore } = require('./testRuns.mts');
const { pgliteDb } = require('../../testUtils/pgliteDb');
const { makeTestStore, TestEditConflict } = require('./tests.mts');

const { pg, db } = pgliteDb();
let max = 50;
const store = makeTestStore(db, { revisionsMax: () => max });

/** A template literal of schema.js by its constant name. */
function shipped(/** @type {string} */ name) {
    const source = fs.readFileSync(path.join(__dirname, 'schema.js'), 'utf8');
    const m = new RegExp(`const ${name} = \`([\\s\\S]*?)\`;`).exec(source);
    assert.ok(m, `schema.js still has ${name}`);
    return m[1];
}
/** The shipped CREATE statements of the old table. */
function oldDdl() {
    const text = fs.readFileSync(path.join(__dirname, 'schema.js'), 'utf8');
    return /`(\s*CREATE TABLE IF NOT EXISTS studio_app_action_tests[\s\S]*?)`/.exec(text)[1];
}

const spec = (n) => ({ scope: { vars: { n } }, mock: {}, expect: [{ path: 'vars.n', op: 'eq', value: n }] });
const action = (actionId) => ({ kind: 'action', target: { actionId }, targetKey: actionId });

before(async () => {
    await pg.exec('CREATE TABLE studio_apps (id TEXT PRIMARY KEY, user_id TEXT NOT NULL)');
    await pg.query("INSERT INTO studio_apps (id, user_id) VALUES ('app_a', 'owner'), ('app_b', 'owner'), ('app_old', 'owner')");
    await pg.exec(oldDdl());
});
after(async () => { await pg.close(); });

test('the first start copies every saved action test as the kind action, statuses renamed, once', async () => {
    await pg.query(`INSERT INTO studio_app_action_tests (id, app_id, action_id, name, spec, created_by, last_status) VALUES
        ('sat_1', 'app_old', 'act_x', 'passes', '{"expect":[]}', 'editor', 'pass'),
        ('sat_2', 'app_old', 'act_x', 'fails', '{"expect":[]}', NULL, 'fail'),
        ('sat_3', 'app_old', 'act_y', 'broke', '{"expect":[]}', NULL, 'error'),
        ('sat_4', 'app_old', 'act_y', 'never', '{"expect":[]}', NULL, NULL)`);
    await pg.exec(shipped('APP_TESTS_DDL') + shipped('APP_TESTS_COPY'));
    const copied = await store.listTests('app_old');
    assert.deepEqual(copied.map((t) => [t.id, t.kind, t.target.actionId, t.name, t.lastStatus, t.revision]), [
        ['sat_2', 'action', 'act_x', 'fails', 'failed', 1],
        ['sat_1', 'action', 'act_x', 'passes', 'passed', 1],
        ['sat_3', 'action', 'act_y', 'broke', 'error', 1],
        ['sat_4', 'action', 'act_y', 'never', null, 1],
    ]);
    assert.equal(copied[1].createdBy, 'editor');
    assert.equal((await store.listRevisions('app_old', 'sat_1')).length, 1);
    // A second copy (another replica starting at the same time) adds nothing.
    await pg.exec(shipped('APP_TESTS_COPY'));
    assert.equal(await store.countTests('app_old'), 4);
    assert.equal((await pg.query('SELECT COUNT(*)::int AS n FROM studio_app_test_revisions')).rows[0].n, 4);
});

test('upsert inserts at revision 1; the same spec keeps the revision, a new one adds a revision', async () => {
    const first = await store.upsertTest('app_a', { ...action('act_1'), name: 'one', spec: spec(1), origin: 'ai', userId: 'editor' });
    assert.equal(first.created, true);
    assert.equal(first.revisionAdded, true);
    assert.match(first.test.id, /^sat_[0-9a-f]{32}$/);
    assert.equal(first.test.revision, 1);
    assert.equal(first.test.origin, 'ai');
    const same = await store.upsertTest('app_a', { ...action('act_1'), name: 'one', spec: spec(1), origin: 'ai', userId: 'editor' });
    assert.equal(same.created, false);
    assert.equal(same.revisionAdded, false);
    assert.equal(same.test.revision, 1);
    const changedSpec = await store.upsertTest('app_a', { ...action('act_1'), name: 'one', spec: spec(2), origin: 'person', userId: 'owner' });
    assert.equal(changedSpec.test.id, first.test.id);
    assert.equal(changedSpec.test.revision, 2);
    assert.equal(changedSpec.test.origin, 'ai', 'the origin is who made the test');
    const revisions = await store.listRevisions('app_a', first.test.id);
    assert.deepEqual(revisions.map((r) => [r.revision, r.origin, r.createdBy]), [[2, 'person', 'owner'], [1, 'ai', 'editor']]);
    assert.deepEqual(revisions[1].spec, spec(1));
});

test('a person confirms the intent; a new intent from a save drops the confirmation', async () => {
    const [t] = await store.listTests('app_a', { names: ['one'] });
    const confirmed = await store.confirmTest('app_a', t.id, 'owner', 'An approved order is marked approved.');
    assert.equal(confirmed.confirmedBy, 'owner');
    assert.equal(confirmed.intent, 'An approved order is marked approved.');
    assert.equal(confirmed.revision, t.revision + 1);
    const keep = await store.upsertTest('app_a', { ...action('act_1'), name: 'one', spec: spec(3), origin: 'ai', userId: 'editor' });
    assert.equal(keep.test.confirmedBy, 'owner', 'an unchanged intent stays confirmed');
    const reworded = await store.upsertTest('app_a', { ...action('act_1'), name: 'one', spec: spec(3), intent: 'Something else.', origin: 'ai', userId: 'editor' });
    assert.equal(reworded.test.confirmedBy, null);
    assert.equal(reworded.test.intent, 'Something else.');
    assert.equal(await store.confirmTest('app_b', t.id, 'owner', 'x'), null, 'another app cannot confirm it');
});

test('revisions beyond the cap are dropped oldest first; 0 keeps every one', async () => {
    max = 2;
    for (const n of [10, 11, 12, 13]) await store.upsertTest('app_a', { ...action('act_cap'), name: 'capped', spec: spec(n), origin: 'person', userId: 'owner' });
    const [t] = await store.listTests('app_a', { targetKeys: ['act_cap'] });
    assert.deepEqual((await store.listRevisions('app_a', t.id)).map((r) => r.revision), [4, 3]);
    max = 0;
    for (const n of [14, 15, 16]) await store.upsertTest('app_a', { ...action('act_cap'), name: 'capped', spec: spec(n), origin: 'person', userId: 'owner' });
    assert.deepEqual((await store.listRevisions('app_a', t.id)).map((r) => r.revision), [7, 6, 5, 4, 3]);
    max = 50;
});

test('statuses, run ids and the touch set are written back; another app\'s id is ignored', async () => {
    const [t] = await store.listTests('app_a', { names: ['one'] });
    const other = await store.upsertTest('app_b', { ...action('act_1'), name: 'one', spec: spec(9), origin: 'person', userId: 'owner' });
    assert.equal(await store.recordTestStatuses('app_a', [{ id: t.id, status: 'passed', runId: 'run_1', touch: { tables: ['tbl_orders'] } }, { id: other.test.id, status: 'failed' }]), 1);
    const [back] = await store.listTests('app_a', { ids: [t.id] });
    assert.equal(back.lastStatus, 'passed');
    assert.equal(back.lastRunId, 'run_1');
    assert.deepEqual(back.touch, { tables: ['tbl_orders'] });
    assert.equal((await store.getTest('app_b', other.test.id)).lastStatus, null);
    assert.deepEqual((await store.listTests('app_a', { statuses: ['passed'] })).map((x) => x.id), [t.id]);
    assert.equal(await store.getTest('app_a', other.test.id), null);
    assert.equal(await store.deleteTest('app_a', other.test.id), false);
});

test('import keeps each test\'s revision and history and leaves an existing one alone', async () => {
    const imported = [
        { ...action('act_9'), name: 'imported', spec: spec(2), intent: 'Kept.', origin: 'person', revision: 2,
            revisions: [{ revision: 1, spec: spec(1), intent: null, origin: 'ai' }, { revision: 2, spec: spec(2), intent: 'Kept.', origin: 'person' }] },
        { ...action('act_1'), name: 'one', spec: spec(99), intent: null, origin: 'person', revision: 1, revisions: [] },
    ];
    assert.equal(await store.importTests('app_a', imported, 'importer'), 1);
    const [t] = await store.listTests('app_a', { names: ['imported'] });
    assert.equal(t.revision, 2);
    assert.equal(t.intent, 'Kept.');
    assert.equal(t.confirmedBy, null, 'a confirmation does not travel: a person of this organisation confirms');
    assert.deepEqual((await store.listRevisions('app_a', t.id)).map((r) => [r.revision, r.origin, r.createdBy]), [[2, 'person', 'importer'], [1, 'ai', 'importer']]);
    assert.notDeepEqual((await store.listTests('app_a', { names: ['one'] }))[0].spec, spec(99));
});

test('deleting a test takes its revisions; deleting the app takes its tests', async () => {
    const [t] = await store.listTests('app_a', { names: ['imported'] });
    assert.equal(await store.deleteTest('app_a', t.id), true);
    assert.equal((await store.listRevisions('app_a', t.id)).length, 0);
    await pg.query("DELETE FROM studio_apps WHERE id = 'app_b'");
    assert.equal(await store.countTests('app_b'), 0);
    assert.ok(await store.countTests('app_a') > 0);
});

test('the store is its read side, write side and import, each usable on its own', async () => {
    const { makeTestReads, makeTestWrites, makeTestImport } = require('./tests.mts');
    let waited = 0;
    const ready = async () => { waited += 1; };
    const writes = makeTestWrites(db, ready, () => 0);
    const saved = await writes.upsertTest('app_a', { ...action('act_parts'), name: 'parts', spec: spec(5), origin: 'person', userId: 'owner' });
    const reads = makeTestReads(db, ready);
    assert.equal((await reads.getTest('app_a', saved.test.id)).name, 'parts');
    assert.equal(await makeTestImport(db, ready).importTests('app_a', [], 'owner'), 0);
    assert.equal(waited, 2, 'every read and write waits for the start; an empty import does not');
    assert.deepEqual(Object.keys(store).sort(), [
        ...Object.keys(reads), ...Object.keys(writes), 'importTests',
    ].sort());
});

test('guarded edits cannot discard an extension, overwrite a fresh confirmation or recreate a deleted test', async () => {
    const input = { ...action('act_race'), name: 'race', spec: spec(1), origin: 'ai', userId: 'editor', intent: 'Check the price.' };
    const { test: first } = await store.upsertTest('app_a', input, null);
    await assert.rejects(() => store.upsertTest('app_a', input, null), TestEditConflict);
    const confirmed = await store.confirmTest('app_a', first.id, 'owner', input.intent, first.revision);
    assert.equal(first.revision, confirmed.revision);
    assert.equal(await store.deleteTest('app_a', first.id, first), false, 'a concurrent confirmation protects the test');
    await assert.rejects(() => store.upsertTest('app_a', { ...input, intent: 'Replace it' }, first), TestEditConflict);
    const { test: next } = await store.upsertTest('app_a', { ...input, spec: spec(2) }, confirmed);
    assert.equal(next.confirmedBy, 'owner');
    assert.equal(await store.deleteTest('app_a', next.id, confirmed), false, 'a concurrent revision protects the test');
    await assert.rejects(() => store.upsertTest('app_a', input, confirmed), TestEditConflict);
    assert.equal(await store.confirmTest('app_a', next.id, 'owner', 'Wrong version', first.revision), null);
    assert.deepEqual((await store.getTest('app_a', next.id)).spec, spec(2));
    await store.deleteTest('app_a', next.id);
    await assert.rejects(() => store.upsertTest('app_a', input, next), TestEditConflict);
    assert.equal((await store.listTests('app_a', { names: ['race'] })).length, 0);
});

test('round history is bounded, app scoped, revision guarded and subject to time-based erasure', async () => {
    const id = 'app_history';
    await pg.query('INSERT INTO studio_apps (id, user_id) VALUES ($1, $2)', [id, 'owner']);
    const { test: t } = await store.upsertTest(id, { ...action('orders'), name: 'History', spec: spec(1), origin: 'person', userId: 'owner' });
    let days = 1;
    const history = makeTestRunStore(db, async () => {}, () => days);
    const outcome = { id: t.id, revision: 1, status: 'passed', detail: { id: t.id, revision: 1, status: 'passed' } };
    const q = { limit: 50, offset: 0 };
    assert.equal(await history.record(id, 'empty', {}, []), false);
    assert.equal(await history.record(id, 'stale', {}, [outcome, { ...outcome, id: 'foreign' }]), false);
    assert.equal((await history.list(id, q)).total, 0);
    for (let i = 0; i <= 50; i++) {
        assert.equal(await history.record(id, 'round_' + i, { verdict: 'passed' }, [outcome]), true);
    }
    const shown = await history.list(id, q);
    assert.equal(shown.total, 50);
    assert.equal(shown.runs[0].roundId, 'round_50');
    assert.equal(await history.get(id, { ...q, roundId: 'round_0' }), null);
    assert.equal(await history.get('app_a', { ...q, roundId: 'round_50' }), null);
    await pg.query("UPDATE studio_app_test_runs SET created_at = NOW() - INTERVAL '2 days' WHERE app_id = $1", [id]);
    assert.equal((await history.list(id, q)).total, 0, 'old rows are hidden before the sweep');
    days = 0;
    assert.equal((await history.list(id, q)).total, 50);
    assert.equal(await history.prune(), 0);
    days = 1;
    assert.equal(await history.prune(), 50);
    assert.equal(await history.record(id, 'last', {}, [outcome]), true);
    await pg.query('DELETE FROM studio_apps WHERE id = $1', [id]);
    assert.equal((await pg.query('SELECT * FROM studio_app_test_runs WHERE app_id = $1', [id])).rows.length, 0);
});
