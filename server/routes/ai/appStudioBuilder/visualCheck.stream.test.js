'use strict';

const { test, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const {
    state, first, edits, call, say, request, unchanged, accepted, event, defaultStore, _setComponentRenderer,
    saved, read, apps, OWNER, seen,
} = require('../../../testUtils/visualBuilder');

let appId, original;
beforeEach(() => { ({ appId, original } = state()); });
afterEach(async () => {
    const store = defaultStore();
    for (const t of await store.listTests(appId)) await store.deleteTest(appId, t.id);
});

const componentTest = {
    kind: 'component', target: { component: 'Badge' }, name: 'Shows updated text',
    spec: { values: {}, expect: [{ path: 'text', op: 'contains', value: 'Interim' }] },
};
const check = (args = componentTest) => call('check', 'app_upsert_test', args);
const insert = (intent = null) => defaultStore().upsertTest(appId, {
    ...componentTest, origin: 'person', userId: OWNER.id, targetKey: 'Badge', intent,
});
const drawn = text => ({ ok: true, text, calls: [], errors: [] });

test('a failed component check neither creates a test nor saves the changed project', async () => {
    _setComponentRenderer(async () => drawn('Wrong'));
    const events = await request(first(), check(), say('I cannot verify it.'), say('Stopped.'));
    await unchanged(events);
    assert.equal(await defaultStore().countTests(appId), 0);
    assert.equal(event(events, 'test_report').at(-1).verdict, 'failed');
    assert.equal(event(events, 'test_report').at(-1).proposal, 'discarded');
    const history = await apps.getBuilderSession(appId, OWNER.id);
    assert.equal(history.messages.at(-1).canCorrect, true);
});

test('a successful new test and its definition land together without public release evidence', async () => {
    let count;
    _setComponentRenderer(async () => drawn('Interim'));
    const events = await request(first(), check(), call('listed', 'app_list_tests', {}), async send => {
        count = await defaultStore().countTests(appId);
        say('The check passed.')(send);
    });
    accepted(events, original);
    assert.equal(count, 0);
    const listed = JSON.parse(seen[3].text).find(m => m.tool_call_id === 'listed');
    assert.match(listed.content, /"status":"passed"/);
    const [test] = await defaultStore().listTests(appId);
    assert.equal(test.name, 'Shows updated text');
    assert.equal(test.lastStatus, null);
    assert.equal(test.lastRelease, null);
    assert.equal(event(events, 'test_report').at(-1).verdict, 'passed');
    assert.equal(event(events, 'test_report').at(-1).proposal, 'saved');
});

test('a saved interaction automatically checks the candidate even when the assistant omits it', async () => {
    const { test: prior } = await insert();
    _setComponentRenderer(async () => drawn('Wrong'));
    const events = await request(first(), say('Ready.'));
    await unchanged(events);
    assert.equal(event(events, 'test_report').at(-1).verdict, 'failed');
    assert.deepEqual(await defaultStore().getTest(appId, prior.id), prior);
});

test('a later source edit invalidates an earlier pass on the same proposed test', async () => {
    let runs = 0;
    _setComponentRenderer(async () => drawn(++runs === 1 ? 'Interim' : 'Final'));
    const second = call('second', 'app_code_edit', edits('Interim', 'Final', state().file.fileVersion + 1));
    const events = await request(first(), check(), second, say('Ready.'));
    await unchanged(events);
    assert.equal(runs, 2);
    assert.equal(await defaultStore().countTests(appId), 0);
    assert.equal(event(events, 'test_report').at(-1).verdict, 'failed');
});

test('an existing test can be strengthened in the same commit, with one new test revision', async () => {
    const { test: prior } = await insert();
    _setComponentRenderer(async () => drawn('Interim'));
    const add = { path: 'errors', op: 'isEmpty' };
    const spec = { values: {}, expect: [...componentTest.spec.expect, add] };
    const events = await request(first(), check({ ...componentTest, spec }), say('Ready.'));
    accepted(events, original);
    const replaced = await defaultStore().getTest(appId, prior.id);
    assert.equal(replaced.revision, prior.revision + 1);
    assert.deepEqual(replaced.spec.expect, spec.expect);
    assert.equal(replaced.origin, 'person');
    assert.equal(replaced.lastStatus, null);
});

test('a concurrent test revision survives and the transaction rolls back its working file updates', async () => {
    const { test: prior } = await insert();
    _setComponentRenderer(async () => drawn('Interim'));
    const events = await request(first(), check(), async send => {
        await insert('Manual edit.');
        say('Ready.')(send);
    });
    await unchanged(events, 'save_conflict');
    const history = await apps.getBuilderSession(appId, OWNER.id);
    assert.equal(history.messages.at(-1).canCorrect, undefined);
    const current = await defaultStore().getTest(appId, prior.id);
    assert.equal(current.intent, 'Manual edit.');
    assert.equal(current.revision, prior.revision + 1);
});

test('a separate successful data change remains visible when an invalid edit is discarded', async () => {
    const data = require('../../../stores/studioAppDataStore');
    const events = await request(first(),
        call('data', 'app_upsert_table', { name: 'Items', fields: [{ key: 'title', type: 'text' }] }),
        call('invalid', 'app_code_edit', edits('Interim', 'Final')), say('I could not finish.'));
    await unchanged(events);
    assert.equal(event(events, 'data_model').length, 1);
    assert.equal((await data.getDataModel(appId, OWNER.id)).model.tables[0].name, 'Items');
    const session = await apps.getBuilderSession(appId, OWNER.id);
    const steps = session.messages.at(-1).toolCalls;
    assert.equal(steps.find(s => s.name === 'app_upsert_table')?.ok, true);
    assert.ok(steps.filter(s => s.name === 'app_code_edit').every(s => !s.ok));
});

test('with existing rows, changing roles keeps the confirmation card without saving private edits', async () => {
    const data = require('../../../stores/studioAppDataStore');
    const setup = await request(call('table', 'app_upsert_table', { name: 'Letters', fields: [{ key: 'title', type: 'text' }] }),
        async send => {
            const tableId = (await data.getDataModel(appId, OWNER.id)).model.tables.find(t => t.name === 'Letters').id;
            call('seed', 'app_seed_records', { tableId, records: [{ title: 'Private' }] })(send);
        }, say('The table is ready.'));
    assert.ok(event(setup, 'tool_call').some(c => c.name === 'app_seed_records' && c.ok));
    original = await saved();
    const roles = [{ key: 'reviewer', name: 'Reviewer' }];
    const events = await request(first(), call('access', 'app_set_roles', { roles }));
    assert.deepEqual(event(events, 'draft'), []);
    assert.equal(event(events, 'review_questions').flatMap(e => e.questions).length, 1);
    assert.equal(event(events, 'done').at(-1).finalized, false);
    assert.equal((await saved()).definitionVersion, original.definitionVersion);
    assert.deepEqual(await read(), state().file);
    assert.deepEqual((await data.getDataModel(appId, OWNER.id)).model.roles ?? [], []);
    const session = await apps.getBuilderSession(appId, OWNER.id);
    assert.equal(session.heldChange.name, 'app_set_roles');
    assert.deepEqual(session.heldChange.args, { roles });
    assert.ok(!session.continueToken);
});
