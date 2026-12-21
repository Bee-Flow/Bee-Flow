'use strict';

const { test, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const {
    state, first, edits, call, say, request, unchanged, accepted, defaultStore, _setComponentRenderer, OWNER, seen, event,
} = require('../../../testUtils/visualBuilder');

afterEach(async () => {
    const { appId } = state();
    const store = defaultStore();
    for (const t of await store.listTests(appId)) await store.deleteTest(appId, t.id);
});

const check = args => call('check', 'app_upsert_test', args);
const componentTest = {
    kind: 'component', target: { component: 'Badge' }, name: 'Uses the entered label',
    spec: { values: {}, expect: [{ path: 'text', op: 'contains', value: 'Interim' }] },
};

const withClick = (click, extra = {}) => ({
    ...componentTest,
    spec: { ...componentTest.spec, journey: [{ fill: 'Label', value: 'Demo' }, { click }], ...extra },
});

function drawWithLabel({ journey }) {
    return Promise.resolve({
        ok: true, text: 'Interim', calls: [], errors: [],
        ...(journey?.[1].click !== 'Use label' ? { interaction: { index: 1, target: 'Use' } } : {}),
    });
}

test('a failed control in a new private test can be relabelled before saving, with all checks intact', async () => {
    const { appId, original } = state();
    _setComponentRenderer(drawWithLabel);
    const events = await request(first(), check(withClick('Use')), say('Verified.'),
        call('repair', 'app_upsert_test', withClick('Use label')), say('Verified the correction.'));
    assert.ok(seen[3]?.text.includes('[STUDIO CONTROL]'));
    accepted(events, original);
    const [row] = await defaultStore().listTests(appId);
    assert.deepEqual(row.spec, withClick('Use label').spec);
    assert.equal(row.revision, 1);
    assert.equal(row.lastStatus, null);
});

test('the assistant cannot change the path to the failed control or the expected result', async () => {
    const { appId } = state();
    _setComponentRenderer(drawWithLabel);
    const changed = withClick('Use label');
    changed.spec.journey[0].value = 'Different';
    const events = await request(first(), check(withClick('Use')),
        call('change_input', 'app_upsert_test', changed),
        call('weaken', 'app_upsert_test', withClick('Use label', { expect: [{ path: 'text', op: 'contains', value: 'Other' }] })),
        say('Stopped.'), say('Cannot correct it.'));
    await unchanged(events);
    assert.equal(await defaultStore().countTests(appId), 0);
});

test('a failed check cannot change a control in an already saved AI test', async () => {
    const { appId } = state();
    const { test: prior } = await defaultStore().upsertTest(appId, {
        ...withClick('Use'), origin: 'ai', userId: OWNER.id, targetKey: 'Badge',
    });
    _setComponentRenderer(drawWithLabel);
    const events = await request(first(), check(withClick('Use')),
        call('repair', 'app_upsert_test', withClick('Use label')), say('Stopped.'));
    await unchanged(events);
    assert.deepEqual(await defaultStore().getTest(appId, prior.id), prior);
});

test('correction of a private test requires the exact draft it just checked', async () => {
    const { appId, file } = state();
    _setComponentRenderer(drawWithLabel);
    const events = await request(first(), check(withClick('Use')),
        call('change', 'app_code_edit', edits('Interim', 'Final', file.fileVersion + 1)),
        call('relabel', 'app_upsert_test', withClick('Use label')), say('Stopped.'), say('Cannot correct it.'));
    await unchanged(events);
    assert.equal(await defaultStore().countTests(appId), 0);
});

test('correcting a control does not allow saving a still failing private test', async () => {
    const { appId } = state();
    _setComponentRenderer(drawWithLabel);
    const events = await request(first(), check(withClick('Use')),
        call('relabel', 'app_upsert_test', withClick('Another')), say('Stopped.'), say('Still incorrect.'));
    await unchanged(events);
    assert.equal(await defaultStore().countTests(appId), 0);
});

test('the owner sees exact saved control names on read, without any test data in the transcript or model input', async () => {
    const { appId, path } = state();
    const step = { fill: 'Type a label', value: 'sample that belongs in the check' };
    const saved = withClick('Use label', {
        journey: [step, { click: 'Use label' }],
        expect: [{ path: 'text', op: 'contains', value: 'private expectation' }],
    });
    await defaultStore().upsertTest(appId, { ...saved, origin: 'ai', userId: OWNER.id, targetKey: 'Badge' });
    const events = await request(call('inspect', 'app_code_read', { path }), say('I reviewed the screen.'));
    const answer = JSON.parse(seen[1].text).at(-1).content;
    assert.match(answer, /^<app-data source="app_code_read">/);
    assert.ok(answer.includes('"keepExactAccessibleNames":["Type a label","Use label"]'));
    assert.doesNotMatch(answer, /private expectation|sample that belongs in the check/);
    assert.doesNotMatch(JSON.stringify(events), /keepExactAccessibleNames|Type a label|private expectation|sample that belongs in the check/);
});

test('closing a turn checks saved interactions first and can recover by repairing the component, preserving the test', async () => {
    const { appId, original, file } = state();
    const { test: prior } = await defaultStore().upsertTest(appId, {
        ...withClick('Use label'), origin: 'ai', userId: OWNER.id, targetKey: 'Badge',
    });
    let count = 0;
    _setComponentRenderer(async () => ({
        ok: true, text: 'Interim', calls: [], errors: [],
        ...(count++ === 0 ? { interaction: { index: 1, target: 'Use label' } } : {}),
    }));
    const events = await request(first(), say('Done.'),
        call('restore', 'app_code_edit', edits('>Interim<', ' aria-label="Use label">Interim<', file.fileVersion + 1)),
        call('verify', 'app_run_tests', { only: [prior.id] }), say('The buttons work.'));
    assert.ok(seen[2]?.text.includes('[STUDIO CHECKS]'), 'assistant can fix the broken behaviour before it lands');
    assert.ok(seen[2].text.includes(prior.id));
    assert.equal(count, 2, 'one failed check and one successful rerun on the latest revision');
    accepted(events, original);
    assert.deepEqual(await defaultStore().getTest(appId, prior.id), prior);
});

test('a project with more than 50 protected checks runs all of them once on the same proposed release', async () => {
    const { appId, original } = state();
    const store = defaultStore();
    const total = 55;
    for (let i = 0; i < total; i++) {
        await store.upsertTest(appId, { ...withClick('Use label'), name: `Check ${i}`, origin: 'ai', userId: OWNER.id, targetKey: 'Badge' });
    }
    let draws = 0;
    _setComponentRenderer(args => {
        draws++;
        return drawWithLabel(args);
    });
    const events = await request(first(), say('Ready.'));
    accepted(events, original);
    assert.equal(draws, total);
    assert.equal((await store.listTests(appId)).filter(t => t.lastStatus).length, 0, 'unpublished checks stay private');
});

test('the chat counts each check on the final version exactly once across the proposal and save gate', async () => {
    const { appId, original } = state();
    for (const name of ['First', 'Second']) {
        await defaultStore().upsertTest(appId, { ...withClick('Use label'), name, origin: 'ai', userId: OWNER.id, targetKey: 'Badge' });
    }
    let draws = 0;
    _setComponentRenderer(args => {
        draws++;
        return drawWithLabel(args);
    });
    const events = await request(first(), check(withClick('Use label')), say('Ready.'));
    accepted(events, original);
    const outcome = event(events, 'test_report').at(-1);
    assert.equal(outcome.proposal, 'saved');
    assert.equal(outcome.summary.total, 3);
    assert.equal(outcome.summary.passed, 3);
    assert.equal(draws, 3);
});
