// @typecheck
'use strict';

const { test, after, before, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const { usePglitePool } = require('../testUtils/pglitePool');
const { ladderPglite } = require('../testUtils/pgliteTemplate');
const { pg, close } = usePglitePool(ladderPglite());
const { resolveFreshAccountPermissions: resolve } = require('./permissions');
const configStore = require('../stores/configStore');

const id = 'person';
const customId = 'role_00000000-0000-4000-8000-00000000000a';
const right = 'use_automations';
const policyKey = 'org_role_permissions_one';

before(async () => {
    await require('../stores/userStore').initDB();
    await configStore.initDB();
    await pg.exec(`
        INSERT INTO organizations (id, name) VALUES ('one', 'One'), ('two', 'Two');
        INSERT INTO groups (id, name, "organizationId") VALUES ('g', 'Team', 'two');
        INSERT INTO users (id, username, "organizationId", status) VALUES ('person','person','one','active');
    `);
});
after(close);

beforeEach(async () => {
    await pg.exec(`
        DELETE FROM config WHERE key = 'org_role_permissions_one';
        DELETE FROM org_role_assignments WHERE user_id = 'person';
        UPDATE users SET "orgRole" = 'member', "organizationId" = 'one', role = 'user', groups = '["g"]' WHERE id = 'person';
        UPDATE groups SET "organizationId" = 'two', "orgRole" = 'member', permissions = '["use_automations"]' WHERE id = 'g';
    `);
});

test('applying or withdrawing a role policy is visible on the very next decision', async t => {
    await pg.exec(`
        UPDATE users SET "orgRole" = 'agent_editor' WHERE id = 'person';
        UPDATE groups SET "organizationId" = 'one', permissions = '[]' WHERE id = 'g';
    `);
    const reads = t.mock.method(configStore, 'getConfigFresh');
    assert.equal((await resolve(id))?.holds(right), true);
    await pg.exec(`INSERT INTO config (key, value) VALUES ('org_role_permissions_one','{"agent_editor":[]}')`);
    assert.equal((await resolve(id))?.holds(right), false);
    await pg.exec(`UPDATE config SET value = '{"agent_editor":[],"member":["use_automations"]}' WHERE key = 'org_role_permissions_one'`);
    assert.equal((await resolve(id))?.holds(right), true);
    assert.equal(reads.mock.calls.filter(c => c.arguments[0] === policyKey).length, 3, 'one role policy read per request');
});

test('a grant elsewhere does not apply and group-only accounts use the current group organisation', async () => {
    assert.equal((await resolve(id))?.holds(right), false);
    await pg.exec(`UPDATE groups SET "organizationId" = 'one' WHERE id = 'g'`);
    assert.equal((await resolve(id))?.holds(right), true);
    await pg.exec(`UPDATE users SET "organizationId" = NULL WHERE id = 'person'`);
    assert.equal((await resolve(id))?.orgId, 'one');
    await pg.exec(`UPDATE users SET groups = '[]' WHERE id = 'person'`);
    assert.equal((await resolve(id))?.orgId, null);
});

test('a custom role cannot outlive revocation on another server', async () => {
    await pg.query(`INSERT INTO org_custom_roles (org_id, id, label, permissions)
        VALUES ('one', $1, 'Authors', '["use_automations"]')`, [customId]);
    await pg.query(`INSERT INTO org_role_assignments (org_id, role_id, user_id) VALUES ('one', $1, 'person')`, [customId]);
    assert.equal((await resolve(id))?.holds(right), true);
    await pg.query('DELETE FROM org_custom_roles WHERE id = $1', [customId]);
    assert.equal((await resolve(id))?.holds(right), false);
});

test('failed or malformed role reads never fall back to editor defaults', async t => {
    await pg.exec(`UPDATE users SET "orgRole" = 'agent_editor' WHERE id = 'person'`);
    for (const policy of ['invalid', { agent_editor: 'invalid' }]) {
        await pg.query('INSERT INTO config (key, value) VALUES ($1, $2) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value', [policyKey, JSON.stringify(policy)]);
        await assert.rejects(resolve(id));
    }
    t.mock.method(configStore, 'getConfigFresh', async () => { throw new Error('offline'); });
    await assert.rejects(resolve(id), /offline/);
});

test('admin elevation, suspension and deleted accounts use the live account', async () => {
    await pg.exec(`UPDATE users SET role = 'admin' WHERE id = 'person'`);
    assert.equal((await resolve(id))?.holds(right), true);
    await pg.exec(`UPDATE users SET status = 'suspended' WHERE id = 'person'`);
    assert.equal(await resolve(id), null);
    await pg.exec(`DELETE FROM users WHERE id = 'person'`);
    assert.equal(await resolve(id), null);
    assert.equal(await resolve(''), null);
});
