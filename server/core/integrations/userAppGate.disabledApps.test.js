// @typecheck
'use strict';

/**
 * The design-time gate (automation palette and validation, App Studio steps) reads the person's switched-off apps
 * the same way the runtime gate does: an auto-enabled app switched off in the Apps picker is off, and a saved
 * enabled list without that companion list keeps today's carve-out.
 *
 * Run: cd server && node --require ./testUtils/registerFeatures.js --test core/integrations/userAppGate.disabledApps.test.js
 */

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { createUserAppGate } = require('./userAppGate');

/**
 * @param {unknown} enabled The saved enabled-apps list.
 * @param {unknown} disabled The saved switched-off apps.
 */
function permitted(enabled, disabled) {
    const { isIntegrationPermittedForUser } = createUserAppGate({
        configStore: { getConfig: async (/** @type {string} */ key) => (key.startsWith('disabled_apps_user_') ? disabled : enabled) },
        resolveOrgAllowList: async () => null,
        webpageToolsAllowed: async () => false,
        lazy: {
            userStore: () => ({ getUser: async () => ({ id: 'u1', organizationId: 'o1', groups: [] }), getOrganization: async () => ({}), getAllGroups: async () => [] }),
            entitlements: () => ({ resolveEntitlements: async () => null }),
            capabilityRegistry: () => ({ getCapability: () => null }),
        },
    });
    return (/** @type {string} */ appId) => isIntegrationPermittedForUser({ userId: 'u1', appId });
}

test('an auto-enabled app switched off in the picker is not permitted', async () => {
    const ask = permitted(['gmail'], ['outlook']);
    assert.equal(await ask('outlook'), false);
    assert.equal(await ask('onedrive'), true);
    assert.equal(await ask('gmail'), true);
});

test('a saved list from before the off list existed keeps the auto-enabled carve-out', async () => {
    const ask = permitted(['gmail'], null);
    assert.equal(await ask('outlook'), true);
    assert.equal(await ask('fireflies'), false);
});

test('an app in the enabled list too is permitted', async () => {
    assert.equal(await permitted(['outlook'], ['outlook'])('outlook'), true);
});
