/**
 * A member who moves to another organisation (or leaves one) through updateUser loses the additional roles of the
 * old organisation, whichever route moved them: those rows grant nothing elsewhere, and would come back to life if
 * the person ever returned. The additional roles of the new organisation stay, and an update that keeps the
 * organisation touches none.
 *
 * Against a real Postgres (@electric-sql/pglite behind db.js, testUtils/pglitePool.js): the real users schema.
 *
 * Run: cd server && node --test stores/user/users.orgMoveRoles.test.js
 */

'use strict';

process.env.NODE_ENV = 'test';

const { test, before, after } = require('node:test');
const assert = require('node:assert');

const { usePglitePool } = require('../../testUtils/pglitePool');

const { close } = usePglitePool();
const users = require('./users');
const { initDB } = require('./schema');
const { run, getAll } = require('../../db');

const rolesOf = async (/** @type {string} */ userId) =>
    (await getAll('SELECT org_id, role_id FROM org_role_assignments WHERE user_id = $1 ORDER BY org_id, role_id', [userId]))
        .map((r) => `${r.org_id}:${r.role_id}`);

before(async () => {
    await initDB();
    for (const id of ['orgA', 'orgB']) await run('INSERT INTO organizations (id, name) VALUES ($1, $1)', [id]);
    assert.strictEqual(await users.createUser({ id: 'ann', username: 'ann', passwordHash: '', organizationId: 'orgA', orgRole: 'member' }), true);
    await run(`INSERT INTO org_role_assignments (org_id, role_id, user_id) VALUES
        ('orgA', 'agent_editor', 'ann'), ('orgA', 'dpo', 'ann'), ('orgB', 'agent_admin', 'ann')`);
});

after(close);

test('an update that keeps the organisation keeps every additional role', async () => {
    assert.strictEqual(await users.updateUser('ann', { displayName: 'Ann', organizationId: 'orgA' }), true);
    assert.deepStrictEqual(await rolesOf('ann'), ['orgA:agent_editor', 'orgA:dpo', 'orgB:agent_admin']);
});

test('moving to another organisation drops the old one\'s additional roles and keeps the new one\'s', async () => {
    assert.strictEqual(await users.updateUser('ann', { organizationId: 'orgB' }), true);
    assert.deepStrictEqual(await rolesOf('ann'), ['orgB:agent_admin']);
});

test('leaving every organisation drops the rest', async () => {
    assert.strictEqual(await users.updateUser('ann', { organizationId: null }), true);
    assert.deepStrictEqual(await rolesOf('ann'), []);
});
