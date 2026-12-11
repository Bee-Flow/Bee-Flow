// @typecheck
/**
 * stores/orgRoleStore.mts on a real Postgres (PGlite) with the real DDL of stores/user/schemaMigrations.js
 * ORG_ROLE_DDL: label uniqueness per organisation, the blocked delete, the cascades on user, group and organisation
 * delete, and the delete-versus-assign race.
 *
 * Run: cd server && node --test stores/orgRoleStore.pg.test.js
 */
'use strict';
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { pgliteDb } = require('../testUtils/pgliteDb');
const { ORG_ROLE_DDL } = require('./user/schemaMigrations');
const { createOrgRoleStore, isCustomRoleId, OrgRoleStoreError } = require('./orgRoleStore.mts');

const { pg, db } = pgliteDb();
const store = createOrgRoleStore({ run: db.query, withTransaction: db.tx });

before(async () => {
    await pg.exec(`
        CREATE TABLE organizations (id TEXT PRIMARY KEY, name TEXT NOT NULL);
        CREATE TABLE users (id TEXT PRIMARY KEY, username TEXT NOT NULL, "displayName" TEXT, "organizationId" TEXT, "orgRole" TEXT DEFAULT '');
        CREATE TABLE groups (id TEXT PRIMARY KEY, "organizationId" TEXT, name TEXT NOT NULL, "orgRole" TEXT DEFAULT '');
        CREATE TABLE invitations (id TEXT PRIMARY KEY, email TEXT NOT NULL, organization_id TEXT NOT NULL, role TEXT DEFAULT 'user',
            status TEXT DEFAULT 'pending', expires_at TIMESTAMPTZ NOT NULL);
        INSERT INTO organizations VALUES ('orgA', 'A'), ('orgB', 'B'), ('orgGone', 'Gone');
        INSERT INTO users (id, username, "displayName", "organizationId", "orgRole") VALUES
            ('ann', 'ann', 'Ann', 'orgA', 'member'), ('bob', 'bob', '', 'orgA', 'member'), ('cid', 'cid', 'Cid', 'orgB', 'member'),
            ('gus', 'gus', 'Gus', 'orgGone', 'member');
        INSERT INTO groups (id, "organizationId", name) VALUES ('gA', 'orgA', 'Sales'), ('gA2', 'orgA', 'Support'), ('gB', 'orgB', 'Ops'),
            ('gGone', 'orgGone', 'Gone group');
    `);
    for (const sql of ORG_ROLE_DDL) await pg.exec(sql);
    // Idempotent: the boot ladder runs it on every start.
    for (const sql of ORG_ROLE_DDL) await pg.exec(sql);
});
after(() => pg.close());

/** @param {Promise<unknown>} p @param {string} code */
async function rejectsWith(p, code) {
    await assert.rejects(p, (/** @type {any} */ e) => e instanceof OrgRoleStoreError && e.code === code);
}

test('a custom role gets a role_<uuid> id, and the table refuses any other id', async () => {
    const role = await store.createCustomRole({ orgId: 'orgA', label: '  Reviewers ', description: ' reads ', permissions: /** @type {any} */ (['use_forms', 'use_forms', 7]), createdBy: 'ann' });
    assert.ok(isCustomRoleId(role.id), role.id);
    assert.equal(role.label, 'Reviewers');
    assert.equal(role.description, 'reads');
    assert.deepEqual(role.permissions, ['use_forms']);
    assert.equal(role.createdBy, 'ann');
    assert.deepEqual(await store.getCustomRole('orgA', role.id), role);
    assert.equal(await store.getCustomRole('orgB', role.id), null, 'another organisation does not see it');
    await assert.rejects(pg.query(`INSERT INTO org_custom_roles (id, org_id, label) VALUES ('member', 'orgA', 'x')`));
    await assert.rejects(pg.query(`INSERT INTO org_custom_roles (id, org_id, label) VALUES ('role_x', 'orgA', 'x')`));
    assert.equal(isCustomRoleId('role_' + 'g'.repeat(36)), false);
    assert.equal(isCustomRoleId('org_admin'), false);
    await store.deleteCustomRole('orgA', role.id);
});

test('a label is unique per organisation, whatever its case', async () => {
    const a = await store.createCustomRole({ orgId: 'orgA', label: 'Auditors', permissions: [] });
    await rejectsWith(store.createCustomRole({ orgId: 'orgA', label: 'AUDITORS', permissions: [] }), 'label_taken');
    const b = await store.createCustomRole({ orgId: 'orgB', label: 'auditors', permissions: [] });
    const other = await store.createCustomRole({ orgId: 'orgA', label: 'Writers', permissions: ['use_forms'] });
    await rejectsWith(store.updateCustomRole('orgA', other.id, { label: 'auditors' }), 'label_taken');
    await rejectsWith(store.createCustomRole({ orgId: 'orgA', label: '   ', permissions: [] }), 'invalid_label');

    const changed = await store.updateCustomRole('orgA', other.id, { description: 'Writes', permissions: ['use_apps'] });
    assert.equal(changed?.label, 'Writers', 'a field not given stays');
    assert.deepEqual(changed?.permissions, ['use_apps']);
    assert.equal(await store.updateCustomRole('orgB', other.id, { label: 'x' }), null, 'not a role of that organisation');
    assert.deepEqual((await store.listCustomRoles('orgA')).map((r) => r.label), ['Auditors', 'Writers']);
    for (const [org, r] of [['orgA', a], ['orgB', b], ['orgA', other]]) await store.deleteCustomRole(/** @type {string} */ (org), /** @type {any} */ (r).id);
});

test('setSubjectRoles replaces one subject\'s roles in its own organisation only', async () => {
    const role = await store.createCustomRole({ orgId: 'orgA', label: 'Planners', permissions: ['use_apps'] });
    const foreign = await store.createCustomRole({ orgId: 'orgB', label: 'Foreign', permissions: [] });

    assert.deepEqual(await store.setSubjectRoles({ orgId: 'orgA', userId: 'ann', roleIds: [role.id, 'dpo', 'dpo'], by: 'bob' }),
        { added: [role.id, 'dpo'], removed: [] });
    assert.deepEqual(await store.setSubjectRoles({ orgId: 'orgA', userId: 'ann', roleIds: ['dpo', 'agent_editor'] }),
        { added: ['agent_editor'], removed: [role.id] });
    await store.setSubjectRoles({ orgId: 'orgA', groupId: 'gA', roleIds: [role.id] });

    await rejectsWith(store.setSubjectRoles({ orgId: 'orgA', userId: 'cid', roleIds: ['dpo'] }), 'subject_not_in_org');
    await rejectsWith(store.setSubjectRoles({ orgId: 'orgA', groupId: 'gB', roleIds: ['dpo'] }), 'subject_not_in_org');
    await rejectsWith(store.setSubjectRoles({ orgId: 'orgA', userId: 'ann', roleIds: [foreign.id] }), 'unknown_role');
    await rejectsWith(store.setSubjectRoles({ orgId: 'orgA', userId: 'ann', groupId: 'gA', roleIds: [] }), 'invalid_subject');
    await rejectsWith(store.setSubjectRoles({ orgId: 'orgA', roleIds: [] }), 'invalid_subject');

    const rows = await store.assignmentsFor('ann', ['gA', 'gB']);
    assert.deepEqual(rows.map((r) => [r.orgId, r.roleId, r.userId, r.groupId]).sort(), [
        ['orgA', 'agent_editor', 'ann', null], ['orgA', 'dpo', 'ann', null], ['orgA', role.id, null, 'gA'],
    ].sort());
    assert.deepEqual(await store.assignmentsFor(null, []), []);
    assert.deepEqual((await store.assignmentsFor(null, ['gA'])).map((r) => r.roleId), [role.id]);

    const ofOrg = await store.assignmentsOfOrg('orgA');
    assert.deepEqual(ofOrg.users.ann.sort(), ['agent_editor', 'dpo']);
    assert.deepEqual(ofOrg.groups, { gA: [role.id] });

    const usage = await store.usageCounts('orgA');
    assert.deepEqual(usage.member, { mainUsers: 2, mainGroups: 0, extraUsers: 0, extraGroups: 0, invitations: 0 });
    assert.deepEqual(usage.dpo, { mainUsers: 0, mainGroups: 0, extraUsers: 1, extraGroups: 0, invitations: 0 });
    assert.deepEqual(usage[role.id], { mainUsers: 0, mainGroups: 0, extraUsers: 0, extraGroups: 1, invitations: 0 });

    // Moving to another organisation: the rows of the old one go.
    await pg.query(`INSERT INTO org_role_assignments (org_id, role_id, user_id) VALUES ('orgB', 'dpo', 'ann')`);
    assert.equal(await store.dropForeignAssignments('ann', 'orgA'), 1);
    assert.deepEqual((await store.assignmentsFor('ann')).map((r) => r.orgId), ['orgA', 'orgA']);

    // A group moved to another organisation: same for its rows.
    await pg.query(`INSERT INTO org_role_assignments (org_id, role_id, group_id) VALUES ('orgB', 'dpo', 'gA')`);
    assert.equal(await store.dropForeignGroupAssignments('gA', 'orgA'), 1);
    assert.deepEqual((await store.assignmentsOfOrg('orgA')).groups, { gA: [role.id] });

    await store.setSubjectRoles({ orgId: 'orgA', userId: 'ann', roleIds: [] });
    await store.setSubjectRoles({ orgId: 'orgA', groupId: 'gA', roleIds: [] });
    await store.deleteCustomRole('orgA', role.id);
    await store.deleteCustomRole('orgB', foreign.id);
});

test('a role still in use cannot be deleted; the answer says who holds it', async () => {
    const role = await store.createCustomRole({ orgId: 'orgA', label: 'Busy', permissions: [] });
    await pg.query(`UPDATE users SET "orgRole" = $1 WHERE id = 'bob'`, [role.id]);
    await pg.query(`UPDATE groups SET "orgRole" = $1 WHERE id = 'gA2'`, [role.id]);
    await store.setSubjectRoles({ orgId: 'orgA', userId: 'ann', roleIds: [role.id] });
    await store.setSubjectRoles({ orgId: 'orgA', groupId: 'gA', roleIds: [role.id] });
    await pg.query(`INSERT INTO invitations (id, email, organization_id, role, status, expires_at) VALUES
        ('i1', 'x@example.test', 'orgA', $1, 'pending', NOW() + INTERVAL '1 day'),
        ('i2', 'y@example.test', 'orgA', $1, 'pending', NOW() - INTERVAL '1 day'),
        ('i3', 'z@example.test', 'orgA', $1, 'accepted', NOW() + INTERVAL '1 day')`, [role.id]);

    const result = await store.deleteCustomRole('orgA', role.id);
    assert.ok(result && 'blocked' in result);
    assert.deepEqual(result.blocked.counts, { mainUsers: 1, mainGroups: 1, extraUsers: 1, extraGroups: 1, invitations: 1 });
    assert.deepEqual(result.blocked.users, [{ id: 'bob', name: 'bob' }, { id: 'ann', name: 'Ann' }]);
    assert.deepEqual(result.blocked.groups, [{ id: 'gA2', name: 'Support' }, { id: 'gA', name: 'Sales' }]);
    assert.ok(await store.getCustomRole('orgA', role.id), 'the role is still there');
    assert.deepEqual((await store.usageCounts('orgA'))[role.id], { mainUsers: 1, mainGroups: 1, extraUsers: 1, extraGroups: 1, invitations: 1 });

    await pg.query(`UPDATE users SET "orgRole" = 'member' WHERE id = 'bob'`);
    await pg.query(`UPDATE groups SET "orgRole" = '' WHERE id = 'gA2'`);
    // Ann left the organisation by a path that kept her row: it no longer counts as holding the role.
    await pg.query(`UPDATE users SET "organizationId" = 'orgB' WHERE id = 'ann'`);
    await store.setSubjectRoles({ orgId: 'orgA', groupId: 'gA', roleIds: [] });
    await pg.query(`UPDATE invitations SET status = 'revoked' WHERE id = 'i1'`);
    assert.equal((await store.usageCounts('orgA'))[role.id], undefined);

    assert.equal(await store.deleteCustomRole('orgB', role.id), null, 'not a role of that organisation');
    assert.deepEqual(await store.deleteCustomRole('orgA', role.id), { deleted: true });
    await pg.query(`UPDATE users SET "organizationId" = 'orgA' WHERE id = 'ann'`);
    assert.equal((await store.assignmentsFor('ann')).some((r) => r.roleId === role.id), false, 'her stale row went with the role');
    assert.equal(await store.getCustomRole('orgA', role.id), null);
    assert.equal(await store.deleteCustomRole('orgA', role.id), null);
});

test('delete versus assign: whichever commits first wins, and the other one sees it', async () => {
    const role = await store.createCustomRole({ orgId: 'orgA', label: 'Raced', permissions: [] });
    await store.setSubjectRoles({ orgId: 'orgA', userId: 'ann', roleIds: [role.id] });
    const blocked = await store.deleteCustomRole('orgA', role.id);
    assert.ok(blocked && 'blocked' in blocked, 'an assignment committed first blocks the delete');
    await store.setSubjectRoles({ orgId: 'orgA', userId: 'ann', roleIds: [] });

    assert.deepEqual(await store.deleteCustomRole('orgA', role.id), { deleted: true });
    await rejectsWith(store.setSubjectRoles({ orgId: 'orgA', userId: 'ann', roleIds: [role.id] }), 'unknown_role');

    // Both at once: never a deleted role with an assignment left behind.
    const again = await store.createCustomRole({ orgId: 'orgA', label: 'Raced again', permissions: [] });
    const [assigned, deleted] = await Promise.allSettled([
        store.setSubjectRoles({ orgId: 'orgA', userId: 'bob', roleIds: [again.id] }),
        store.deleteCustomRole('orgA', again.id),
    ]);
    const left = (await pg.query(`SELECT COUNT(*)::int AS n FROM org_role_assignments WHERE role_id = $1`, [again.id])).rows[0];
    const exists = !!(await store.getCustomRole('orgA', again.id));
    if (exists) {
        assert.equal(assigned.status, 'fulfilled');
        assert.ok(deleted.status === 'fulfilled' && deleted.value && 'blocked' in deleted.value);
    } else {
        assert.equal(assigned.status, 'rejected');
        assert.equal(/** @type {any} */ (left).n, 0);
    }
    await store.setSubjectRoles({ orgId: 'orgA', userId: 'bob', roleIds: [] });
    await store.deleteCustomRole('orgA', again.id);
});

test('assignments go with their user, their group and their organisation; custom roles with their organisation', async () => {
    const role = await store.createCustomRole({ orgId: 'orgGone', label: 'Doomed', permissions: [] });
    await store.setSubjectRoles({ orgId: 'orgGone', userId: 'gus', roleIds: [role.id, 'dpo'] });
    await store.setSubjectRoles({ orgId: 'orgGone', groupId: 'gGone', roleIds: [role.id] });
    await store.setSubjectRoles({ orgId: 'orgA', userId: 'bob', roleIds: ['dpo'] });
    await store.setSubjectRoles({ orgId: 'orgA', groupId: 'gA2', roleIds: ['dpo'] });

    await pg.query(`DELETE FROM users WHERE id = 'bob'`);
    await pg.query(`DELETE FROM groups WHERE id = 'gA2'`);
    assert.deepEqual(await store.assignmentsFor('bob', ['gA2']), []);

    await pg.query(`DELETE FROM organizations WHERE id = 'orgGone'`);
    const count = async (/** @type {string} */ sql) => (await pg.query(sql)).rows[0];
    assert.deepEqual(await count(`SELECT COUNT(*)::int AS n FROM org_custom_roles WHERE org_id = 'orgGone'`), { n: 0 });
    assert.deepEqual(await count(`SELECT COUNT(*)::int AS n FROM org_role_assignments WHERE org_id = 'orgGone'`), { n: 0 });
});
