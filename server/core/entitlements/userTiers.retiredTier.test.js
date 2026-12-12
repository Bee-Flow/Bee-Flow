'use strict';

/**
 * The tiers a person may pick (core/entitlements/userTiers.js) after the Flow
 * tier (`standard`) was retired:
 *
 *   - `standard` is never offered, whatever the groups list;
 *   - a group whose allowed tiers still name `standard` allows thinking, the
 *     tier a stored `standard` choice now runs on.
 *
 * Run: cd server && node --test core/entitlements/userTiers.retiredTier.test.js
 */

process.env.NODE_ENV = 'test';

const { test } = require('node:test');
const assert = require('node:assert');

const { useConfigRows } = require('../../testUtils/configRows');

const config = useConfigRows();

const userStore = require('../../stores/userStore');
const { getPermittedTierKeys } = require('./userTiers');

test.after(config.restore);
test.beforeEach(config.reset);

/**
 * @param {import('node:test').TestContext} t
 * @param {Array<{ id: string, allowedTiers?: string[] }>} groups
 */
function groupsOf(t, groups) {
    t.mock.method(userStore, 'getUser', async () => ({ id: 'u1', organizationId: 'org1', groups: groups.map(g => g.id) }));
    t.mock.method(userStore, 'getAllGroups', async () => groups);
}

test('the retired `standard` tier is not offered to a person in no group', async (t) => {
    groupsOf(t, []);
    const keys = await getPermittedTierKeys({ userId: 'u1' });
    assert.strictEqual(keys.has('standard'), false);
    assert.strictEqual(keys.has('thinking'), true);
});

test('a group that still lists `standard` allows thinking instead', async (t) => {
    groupsOf(t, [{ id: 'g1', allowedTiers: ['fast', 'standard'] }]);
    const keys = await getPermittedTierKeys({ userId: 'u1' });
    assert.deepStrictEqual([...keys].sort(), ['fast', 'thinking']);
});
