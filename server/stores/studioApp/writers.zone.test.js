/**
 * A write that may change an app's data zone (stores/lib/appTimeZone.mts) drops the engine's cached
 * zone at once: a publish, a draft save and a restore. Without it, writes on this replica would keep
 * the old zone for up to a minute, and a date stored in that window stays on the old day.
 *
 * Run: node --test stores/studioApp/writers.zone.test.js
 */

'use strict';

const test = require('node:test');
const assert = require('node:assert');

process.env.NODE_ENV = 'test';

const { createRecordingDb } = require('../../testUtils/mockDb');

const T = '2026-01-01T00:00:00.000Z';
const mock = createRecordingDb({
    tables: {
        studio_apps: [{
            id: 'app-z', user_id: 'u1', organization_id: null, project_id: null, name: 'Zone', description: '',
            definition: '{"schemaVersion":3,"format":{"timeZone":"Europe/Amsterdam"}}', definition_version: 2,
            published_definition: null, published_version: null, is_published: false, shared_groups: '[]',
            created_at: T, updated_at: T,
        }],
        studio_app_versions: [{ id: 'v-z', app_id: 'app-z', user_id: 'u1', definition: '{"schemaVersion":1}', summary: 'Published', created_at: T }],
    },
});
// The real db module, its pool answered by the double; the store's collaborators through its own seam.
test.after(mock.attachPool());

const store = require('../studioAppStore');
const forgotten = [];
require('./deps').install({
    studioAppDbStore: () => ({ forgetTimeZone: (/** @type {string} */ appId) => forgotten.push(appId) }),
    automationUsageSync: () => ({ reconcileAppAutomationUsageDetached: () => {}, purgeAppAutomationUsage: async () => {} }),
    managedPartsDefault: () => ({ assertManagedWrite: async () => {}, managedInfo: async () => null }),
});

test('publishing, saving the draft and restoring a version each forget the cached zone', async () => {
    forgotten.length = 0;
    assert.strictEqual(await store.setStudioAppPublished('app-z', true, 'u1'), true);
    assert.deepStrictEqual(forgotten, ['app-z'], 'publish');

    forgotten.length = 0;
    const saved = await store.saveDefinition('app-z', 'u1', { schemaVersion: 3, format: { timeZone: 'America/New_York' } });
    assert.ok(saved && saved.ok, JSON.stringify(saved));
    assert.deepStrictEqual(forgotten, ['app-z'], 'draft save');

    forgotten.length = 0;
    assert.ok(await store.restoreVersion('app-z', 'v-z', 'u1'));
    assert.deepStrictEqual(forgotten, ['app-z'], 'restore');
});

test('a write that changed nothing keeps the cache', async () => {
    forgotten.length = 0;
    assert.strictEqual(await store.setStudioAppPublished('app-z', true, 'someone-else'), false);
    assert.deepStrictEqual(forgotten, []);
});
