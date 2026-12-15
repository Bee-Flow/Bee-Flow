// @typecheck strict
'use strict';

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { usePglitePool } = require('../../testUtils/pglitePool');
const { pg, close } = usePglitePool();
const { initDB } = require('./schema');
const { getUser, getUserAvatarsByIds } = require('./users');
const { getAllGroups } = require('./groups');
const { getAllRoles } = require('./roles');

before(async () => {
    await initDB();
    await pg.exec(`
        INSERT INTO users (id, username, "displayName", provider, "organizationId", "orgRole", groups, avatar)
          VALUES ('reader', 'demo', 'Demo', 'nextcloud_connector', 'home', 'member', '["team"]', 'picture');
        INSERT INTO groups (id, name, "organizationId", "orgRole", roles, permissions, granted_capabilities)
          VALUES ('team', 'Team', 'home', 'member', '["fin"]', '["view"]', '["automations"]'),
                 ('other', 'Other', 'elsewhere', 'org_admin', '[]', '["all"]', '[]');
        INSERT INTO roles (id, name, permissions) VALUES ('fin', 'Finance', '["use"]'), ('else', 'Other', '["all"]');
    `);
});
after(close);

test('access checks read current status, identity and memberships without the profile or keys', async () => {
    const read = () => getUser('reader', { accessOnly: true });
    assert.deepEqual(await read(), {
        id: 'reader', role: 'user', status: 'active', organizationId: 'home', orgRole: 'member',
        provider: 'nextcloud_connector', groups: ['team'],
    });
    await pg.exec("UPDATE users SET status='suspended', groups='[]' WHERE id='reader'");
    assert.equal((await read())?.status, 'suspended');
    assert.deepEqual((await read())?.groups, []);
    assert.equal((await getUser('reader'))?.avatar, 'picture');
    assert.equal(await getUser('missing', { accessOnly: true }), null);
});

test('role and group reads fetch only the requested grant sources', async () => {
    assert.deepEqual(await getAllGroups({ accessIds: ['team', 'team', 'missing'] }), [{
        id: 'team', organizationId: 'home', orgRole: 'member',
        roles: ['fin'], permissions: ['view'], granted_capabilities: ['automations'],
    }]);
    assert.deepEqual(await getAllRoles({ accessIds: ['fin'] }), [{ id: 'fin', permissions: ['use'] }]);
    assert.deepEqual(await getAllGroups({ accessIds: [] }), []);
    assert.deepEqual(await getAllRoles({ accessIds: [] }), []);
    assert.ok((await getAllGroups()).some(g => g.id === 'other'));
    assert.ok((await getAllRoles()).some(r => r.id === 'else'));
});

test('the run history can name a starter without loading their avatar', async () => {
    assert.deepEqual(await getUserAvatarsByIds(['reader'], { namesOnly: true }),
        [{ id: 'reader', username: 'demo', displayName: 'Demo' }]);
    assert.equal((await getUserAvatarsByIds(['reader']))[0]?.avatar, 'picture');
});

test('integration gates fetch only current group restrictions, even in a large directory', async () => {
    await pg.exec(`
        INSERT INTO groups (id, name)
          SELECT 'separate-' || n, 'Separate ' || n FROM generate_series(1, 500) AS n;
        UPDATE groups SET disabled_integrations='["nextcloud-deck"]' WHERE id='team';
    `);
    const read = () => getAllGroups({ integrationGroupIds: ['team', 'team', null, 'missing'] });
    const scoped = await read();
    assert.equal(scoped.length, 1);
    assert.deepEqual(scoped, [{ id: 'team', disabled_integrations: ['nextcloud-deck'] }]);
    await pg.exec("UPDATE groups SET disabled_integrations='[]' WHERE id='team'");
    assert.deepEqual(await read(), [{ id: 'team', disabled_integrations: [] }]);
    assert.deepEqual(await getAllGroups({ integrationGroupIds: [] }), []);
    assert.deepEqual(await getAllGroups({ integrationGroupIds: null }), []);
});
