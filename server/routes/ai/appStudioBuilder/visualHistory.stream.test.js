'use strict';

const { test, beforeEach, afterEach } = require('node:test');
const {
    state, first, call, say, request, accepted, defaultStore, _setComponentRenderer, apps, OWNER,
} = require('../../../testUtils/visualBuilder');
const assert = require('node:assert/strict');
const { canonicalizeAppDefinition } = require('../../../appStudio/canonicalize');

let appId, original;
beforeEach(() => {
    ({ appId, original } = state());
    _setComponentRenderer(async () => ({ ok: true, text: 'Interim', calls: [], errors: [] }));
});

afterEach(async () => {
    const store = defaultStore();
    const active = await store.listTests(appId);
    for (const row of active) await store.deleteTest(appId, row.id);
});

const componentTest = {
    kind: 'component', target: { component: 'Badge' }, name: 'Shows updated text',
    spec: { expect: [{ path: 'text', op: 'contains', value: 'Interim' }] },
};
const check = (args = componentTest) => call('check', 'app_upsert_test', args);
const insert = () => defaultStore().upsertTest(appId, { ...componentTest, origin: 'person', userId: OWNER.id, targetKey: 'Badge' });

async function saveOwnerDefinition(definition, version, extra = {}) {
    const { def } = canonicalizeAppDefinition(definition);
    const result = await apps.saveDefinition(appId, OWNER.id, def, { expectedVersion: version, ...extra });
    assert.ok(result.ok);
    return result.version;
}

test('reversing a saved visual change also reverses its brand-new AI checks, with the same ids on redo', async () => {
    const applied = accepted(await request(first(), check(), say('Ready')), original);
    const store = defaultStore();
    const [added] = await store.listTests(appId);
    assert.equal(added.origin, 'ai');
    let version = original.definitionVersion + 1;
    const conflict = await apps.saveDefinition(appId, OWNER.id, original.definition, { expectedVersion: original.definitionVersion });
    assert.ok(conflict.conflict);
    assert.equal(await store.countTests(appId), 1);
    version = await saveOwnerDefinition(original.definition, version);
    assert.equal(await store.countTests(appId), 0);
    assert.deepEqual(await store.listTests(appId, { kinds: ['component'] }), []);
    assert.equal(await store.getTest(appId, added.id), null);
    assert.equal(await store.confirmTest(appId, added.id, OWNER.id, 'A stale dialog'), null);
    assert.equal(await store.recordTestStatuses(appId, [{ id: added.id, revision: 1, status: 'failed' }]), 0);
    version = await saveOwnerDefinition(applied, version);
    assert.deepEqual(await store.getTest(appId, added.id), added);
    assert.equal((await store.listRevisions(appId, added.id)).length, 1);
    const confirmed = await store.confirmTest(appId, added.id, OWNER.id, 'I reviewed this behaviour');
    await saveOwnerDefinition(original.definition, version);
    assert.deepEqual(await store.getTest(appId, added.id), confirmed, 'reviewing the test separates it from draft history');
});

test('a visual undo leaves manual and previously stored tests alone, even for the same component', async () => {
    const prior = await insert();
    accepted(await request(first(), check({ ...componentTest, name: 'Another check' }), say('Ready')), original);
    const store = defaultStore();
    assert.equal(await store.countTests(appId), 2);
    await saveOwnerDefinition(original.definition, original.definitionVersion + 1);
    assert.deepEqual(await store.listTests(appId), [prior.test]);
});

test('an unrelated manual edit or a different origin cannot silently undo a check', async () => {
    const store = defaultStore();
    const applied = accepted(await request(first(), check(), say('Ready')), original);
    const [added] = await store.listTests(appId);
    let version = await saveOwnerDefinition(original.definition, original.definitionVersion + 1, { origin: 'ai' });
    assert.ok(await store.getTest(appId, added.id));
    version = await saveOwnerDefinition(applied, version);
    const unrelated = structuredClone(original.definition);
    unrelated.screens[0].name = 'A different screen';
    await saveOwnerDefinition(unrelated, version);
    assert.ok(await store.getTest(appId, added.id));
});

test('a recorded test stays active on a manual undo', async () => {
    const store = defaultStore();
    accepted(await request(first(), check(), say('Ready')), original);
    const [added] = await store.listTests(appId);
    await store.recordTestStatuses(appId, [{ id: added.id, revision: 1, status: 'passed' }]);
    await saveOwnerDefinition(original.definition, original.definitionVersion + 1);
    assert.equal((await store.getTest(appId, added.id)).lastStatus, 'passed');
});

test('redo keeps an independently reused test name instead of failing the draft save', async () => {
    const applied = accepted(await request(first(), check(), say('Ready')), original);
    const version = await saveOwnerDefinition(original.definition, original.definitionVersion + 1);
    const newer = await insert();
    await saveOwnerDefinition(applied, version);
    assert.deepEqual(await defaultStore().listTests(appId), [newer.test]);
});

test('saving a test yourself separates it from automatic undo even when its spec stays identical', async () => {
    accepted(await request(first(), check(), say('Ready')), original);
    const store = defaultStore();
    const [added] = await store.listTests(appId);
    const saved = await store.upsertTest(appId, { ...added, origin: 'person', userId: OWNER.id });
    assert.equal(saved.test.revision, 1);
    await saveOwnerDefinition(original.definition, original.definitionVersion + 1);
    assert.deepEqual(await defaultStore().listTests(appId), [saved.test]);
});

test('publication makes a new test independent of automatic undo', async () => {
    accepted(await request(first(), check(), say('Ready')), original);
    const db = require('../../../db');
    await db.run('UPDATE studio_apps SET published_at = NOW() WHERE id = $1', [appId]);
    await saveOwnerDefinition(original.definition, original.definitionVersion + 1);
    assert.equal(await defaultStore().countTests(appId), 1);
});
