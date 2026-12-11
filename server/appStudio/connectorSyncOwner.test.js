/**
 * Whether a connector sync may run as the app's owner (connectorSyncOwner.mts): an active owner
 * with App Studio may; a missing or deactivated owner, or one without App Studio, may not, and the
 * refusal names which.
 *
 * Run: cd server && node --test appStudio/connectorSyncOwner.test.js
 */

'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const { ownerRefusal } = require('./connectorSyncOwner.mts');

const app = { userId: 'owner-1', organizationId: 'org-1' };
const readers = ({ user = { id: 'owner-1', active: true }, studio = true } = {}) => {
    const asked = [];
    return {
        asked,
        deps: {
            getUser: async (id) => { asked.push(['user', id]); return user; },
            isActiveAccount: (u) => u.active === true,
            hasAppStudio: async (who) => { asked.push(['studio', who]); return studio; },
        },
    };
};

test('an active owner with App Studio may sync', async () => {
    const { deps, asked } = readers();
    assert.equal(await ownerRefusal(app, deps), null);
    assert.deepEqual(asked, [['user', 'owner-1'], ['studio', { userId: 'owner-1', orgId: 'org-1' }]]);
});

test('a deactivated owner does not sync', async () => {
    const { deps } = readers({ user: { id: 'owner-1', active: false } });
    assert.equal((await ownerRefusal(app, deps)).code, 'owner_inactive');
});

test('an owner who is gone does not sync', async () => {
    const { deps, asked } = readers({ user: null });
    assert.equal((await ownerRefusal(app, deps)).code, 'owner_inactive');
    assert.equal(asked.length, 1, 'the licence is not asked about an owner who is not there');
});

test('an owner without App Studio does not sync', async () => {
    const { deps } = readers({ studio: false });
    const refused = await ownerRefusal(app, deps);
    assert.equal(refused.code, 'capability_off');
    assert.match(refused.message, /App Studio/);
});
