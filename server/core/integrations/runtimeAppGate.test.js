// @typecheck
/**
 * The per-run app list (`enabledAppsOverride`, a Cowork task's own apps) is an explicit answer: an app the picker
 * offers and the list leaves out stays off, auto-enabled or not. Apps the picker never offers (web search, memory,
 * the Nextcloud family) keep their carve-out, because no list can ever name them. The user's saved enabled list keeps
 * the carve-out for every auto-enabled app: it carries no marker of which apps existed when it was saved. The apps the
 * picker switched off are stored beside it (userDisabledApps.mts), and those are off.
 *
 * Run: cd server && node --require ./testUtils/registerFeatures.js --test core/integrations/runtimeAppGate.test.js
 */

'use strict';

const { test } = require('node:test');
const assert = require('node:assert');
const { createRuntimeAppGate } = require('./runtimeAppGate');

/**
 * @param {unknown} saved The saved enabled-apps list.
 * @param {unknown} [disabled] The saved switched-off apps (absent on a list saved before they were stored).
 */
function gateWith(saved, disabled = null) {
    return createRuntimeAppGate({
        configStore: { getConfig: async (/** @type {string} */ key) => (key.startsWith('disabled_apps_user_') ? disabled : saved) },
        resolveOrgAllowList: async () => null,
        resolveOrgActiveSet: async () => null,
        lazy: {
            userStore: () => ({ getUser: async () => ({ id: 'u1', organizationId: 'o1', groups: [] }), getOrganization: async () => ({}), getAllGroups: async () => [] }),
            entitlements: () => ({ resolveEntitlements: async () => null }),
            capabilityRegistry: () => ({ getCapability: () => null }),
        },
    });
}

const ask = async (/** @type {unknown} */ saved, /** @type {string[] | null} */ override, /** @type {unknown} */ disabled = null) =>
    (await gateWith(saved, disabled)({ userId: 'u1', session: null, isAdmin: false, enabledAppsOverride: override })).isAppOn;

test('an explicit run list keeps the auto-enabled apps (an old list never had to name them)', async () => {
    assert.strictEqual((await ask(null, []))('outlook'), true);
    assert.strictEqual((await ask(null, ['gmail']))('onedrive'), true);
});

test('an explicit run list keeps the apps no picker can offer', async () => {
    const isAppOn = await ask(null, ['gmail']);
    for (const app of ['agent-search', 'memory', 'workspace', 'nextcloud', 'nextcloud-calendar', 'image-gen', 'maps']) {
        assert.strictEqual(isAppOn(app), true, `${app} is never in a list, so its absence says nothing`);
    }
    assert.strictEqual(isAppOn('fireflies'), false);
});

test('the saved preference keeps the auto-enabled carve-out (no marker says which apps it knew)', async () => {
    const isAppOn = await ask(['gmail'], null);
    assert.strictEqual(isAppOn('outlook'), true);
    assert.strictEqual(isAppOn('fireflies'), false);
});

test('an app switched off in the picker is off, auto-enabled or not', async () => {
    const isAppOn = await ask(['gmail'], null, ['outlook', 'maps']);
    assert.strictEqual(isAppOn('outlook'), false, 'Outlook was switched off in the Apps picker');
    assert.strictEqual(isAppOn('maps'), false);
    assert.strictEqual(isAppOn('google-maps'), false, 'an alias of a switched-off app is the same app');
    assert.strictEqual(isAppOn('onedrive'), true, 'an auto-enabled app nobody switched off stays on');
    assert.strictEqual(isAppOn('gmail'), true);
});

test('an app in the enabled list too is on: a client that knows nothing of the off list switched it back on', async () => {
    assert.strictEqual((await ask(['gmail', 'outlook'], null, ['outlook']))('outlook'), true);
});

test('a run with its own list (a Cowork task, an App Studio connector) is not narrowed by the saved off list', async () => {
    assert.strictEqual((await ask(['gmail'], ['outlook'], ['outlook']))('outlook'), true);
});

test('a switched-off app stays off even when nothing else was ever saved', async () => {
    assert.strictEqual((await ask(null, null, ['outlook']))('outlook'), false);
    assert.strictEqual((await ask(null, null, ['outlook']))('gmail'), true);
});

test('a skill that brings the app along still lifts the preference', async () => {
    const gate = await gateWith(['gmail'], ['outlook'])({ userId: 'u1', session: null, isAdmin: false, extraEnabledApps: ['outlook'] });
    assert.strictEqual(gate.isAppOn('outlook'), true);
});
