'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readRunArgs, selectTests } = require('./selection.mts');
const { touchedTests } = require('./roundTier.mts');
const { releaseOf } = require('../goLive/release.mts');

const row = (id, over = {}) => ({
    id, kind: 'action', name: 'Shared', target: { actionId: id }, targetKey: id,
    revision: 1, lastStatus: 'passed', lastRelease: { revision: 1, fingerprint: 'now' }, ...over,
});
const rows = [
    row('a', { lastStatus: 'failed' }),
    row('b', { kind: 'screen', name: 'a', lastStatus: 'error' }),
    row('c', { lastStatus: 'infra', revision: 2 }),
    row('d', { lastStatus: null }),
    row('e'),
];
const ids = args => selectTests(rows, args, 'now').list.map(t => t.id);
const read = args => readRunArgs({ appId: 'desk', ...args });

test('empty, misspelled or ambiguous filters never expand to a full run', () => {
    for (const arg of ['only', 'names', 'actionIds']) {
        for (const value of [[], null, ['   '], [false], Array(51).fill('a')]) assert.match(read({ [arg]: value }).error, new RegExp(arg));
    }
    for (const args of [{ name: 'Missing s' }, { status: 'fail' }, { kind: 'unknown' }, { expectVersion: -1 }, { expectReleaseId: ' ' }]) {
        assert.ok(read(args).error);
    }
    assert.deepEqual(read({ only: [' a ', 'a'] }).only, ['a']);
});

test('filter intersections use the displayed status and give an exact id priority over a matching name', () => {
    assert.deepEqual(ids({ only: ['a'] }), ['a']);
    assert.deepEqual(ids({ names: ['a'] }), ['b']);
    assert.deepEqual(ids({ only: ['Shared'], actionIds: ['d', 'e'], kind: 'action', status: 'passed' }), ['e']);
    assert.deepEqual(ids({ status: 'issues' }), ['a', 'b', 'c']);
    assert.deepEqual(ids({ status: 'not_run' }), ['c', 'd']);
    assert.deepEqual(ids({ status: 'infra' }), []);
    assert.deepEqual(selectTests(rows, { only: ['a', 'removed'] }, 'now').missing, ['removed']);
});

test('a fast run keeps new, revised, previously unsuccessful and stale input checks even after publication', async () => {
    const model = { tables: [] };
    const publishedDefinition = { actions: { a: { kind: 'toast', message: 'before' }, b: { kind: 'toast' } } };
    const def = { actions: { ...publishedDefinition.actions, a: { kind: 'toast', message: 'after' } } };
    const target = { app: { id: 'desk', publishedDefinition, definition: def }, def, model, releaseId: releaseOf(def, model).fingerprint };
    const lastRelease = { revision: 1, fingerprint: releaseOf(publishedDefinition, model).fingerprint };
    const cases = [
        row('a', { lastRelease }), row('b', { lastRelease }),
        row('new', { lastRelease: null, lastStatus: null }), row('edited', { lastRelease, revision: 2 }),
        row('failed', { lastRelease, lastStatus: 'failed' }), row('fixtures'),
    ];
    const fast = async t => (await touchedTests(t, cases, async () => model)).map(x => x.id);
    assert.deepEqual(await fast(target), ['a', 'new', 'edited', 'failed', 'fixtures']);
    assert.deepEqual(await fast({ ...target, app: {} }), cases.map(x => x.id));
});
