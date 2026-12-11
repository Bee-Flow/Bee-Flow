/**
 * auth/orgRoleCatalog.mts: what a role id means in one organisation. Built-in ids resolve through the org's Roles
 * screen, a custom id only in the organisation that defined it, anything else to nothing; a custom role never holds a
 * forbidden permission, however its row was written.
 *
 * Run: cd server && node --test auth/orgRoleCatalog.test.js
 */

process.env.NODE_ENV = 'test';

const { test } = require('node:test');
const assert = require('node:assert/strict');

// permissionsCatalog reads the permissions barrel's wiring when it loads.
require('./permissionsDeps').wireDeps({ userStore: () => ({}) });
const catalogModule = require('./orgRoleCatalog.mts');
const { createOrgRoleCatalog, FORBIDDEN_CUSTOM_PERMISSIONS, customGrantable, sanitizeCustomPermissions, isCustomRoleId, builtinRoleIds, isBuiltinRoleId } = catalogModule;
const orgRoles = require('../config/orgRoles.json');

const RA = 'role_00000000-0000-4000-8000-00000000000a';
const RB = 'role_00000000-0000-4000-8000-00000000000b';

/** @param {Partial<import('./orgRoleCatalog.mts').OrgRoleCatalogDeps>} [over] */
function make(over = {}) {
    const reads = /** @type {string[]} */ ([]);
    /** @type {Record<string, any[]>} */
    const rows = {
        orgA: [{ id: RA, orgId: 'orgA', label: 'Reviewers', permissions: ['use_forms', 'all', 'org_admin', 'admin_support', 'manage_users', 'nonsense'] }],
        orgB: [{ id: RB, orgId: 'orgB', label: 'Ops', permissions: ['use_apps'] }],
    };
    const cat = createOrgRoleCatalog({
        listCustomRoles: async (orgId) => { reads.push(orgId); return rows[orgId] || []; },
        resolveBuiltin: async (orgId) => ({ member: [`member_in_${orgId}`], org_admin: ['org_admin', 'manage_users'], dpo: ['dpo'] }),
        ...over,
    });
    return { cat, reads, rows };
}

test('no built-in role id looks like a custom one, and every built-in marker is forbidden in a custom role', () => {
    for (const id of Object.keys(orgRoles)) {
        assert.equal(id.startsWith('role_'), false, id);
        assert.equal(isCustomRoleId(id), false, id);
        if (id !== 'member') {
            assert.ok(orgRoles[id].permissions.includes(id), `${id} carries its own marker`);
            assert.ok(FORBIDDEN_CUSTOM_PERMISSIONS.has(id), `${id} marker is forbidden`);
        }
    }
    assert.deepEqual(builtinRoleIds(), Object.keys(orgRoles));
    assert.equal(isBuiltinRoleId('admin'), true, 'the legacy spelling of org_admin');
    assert.equal(isBuiltinRoleId(RA), false);
    assert.equal(isBuiltinRoleId('role_'), false);
});

test('customGrantable is the catalogue minus the forbidden ids', () => {
    const grantable = customGrantable();
    for (const id of ['all', 'admin_support', 'org_admin', 'dpo', 'isms_auditor', 'agent_admin', 'agent_editor']) {
        assert.ok(FORBIDDEN_CUSTOM_PERMISSIONS.has(id), id);
        assert.equal(grantable.includes(id), false, id);
    }
    for (const id of ['manage_users', 'use_forms', 'admin_security', 'use_meeting_notes']) assert.ok(grantable.includes(id), id);
    assert.deepEqual(sanitizeCustomPermissions(['use_forms', 'all', 'x', 'manage_users', 'use_forms']),
        grantable.filter((id) => id === 'manage_users' || id === 'use_forms'), 'catalogue order, forbidden and unknown ids dropped');
    assert.deepEqual(sanitizeCustomPermissions('use_forms'), []);
});

test('a custom role holds in its own organisation only, and never a forbidden permission', async () => {
    const { cat } = make();
    assert.deepEqual(await cat.rolePermissionsInOrg(RA, 'orgA'), ['manage_users', 'use_forms']);
    assert.equal(await cat.rolePermissionsInOrg(RA, 'orgB'), null, 'another organisation');
    assert.equal(await cat.rolePermissionsInOrg(RA, null), null, 'no organisation');
    assert.equal(await cat.rolePermissionsInOrg('role_00000000-0000-4000-8000-0000000000ff', 'orgA'), null, 'unknown custom id');
    assert.equal(await cat.rolePermissionsInOrg('superuser', 'orgA'), null, 'unknown id');
    assert.equal(await cat.rolePermissionsInOrg('', 'orgA'), null);
});

test('a built-in role resolves through the organisation\'s Roles screen; the legacy admin is org_admin', async () => {
    const { cat } = make();
    assert.deepEqual(await cat.rolePermissionsInOrg('member', 'orgA'), ['member_in_orgA']);
    assert.deepEqual(await cat.rolePermissionsInOrg('admin', 'orgA'), ['org_admin', 'manage_users']);
    assert.deepEqual(await cat.rolePermissionsInOrg('isms_auditor', 'orgA'), [], 'a built-in id the mapping does not carry grants nothing');
});

test('exists, assignable as an additional role, and the label', async () => {
    const { cat } = make();
    assert.equal(await cat.roleExistsInOrg(RA, 'orgA'), true);
    assert.equal(await cat.roleExistsInOrg(RA, 'orgB'), false);
    assert.equal(await cat.roleExistsInOrg('dpo', 'orgB'), true);
    assert.equal(await cat.roleExistsInOrg('nope', 'orgB'), false);
    assert.equal(await cat.isAssignableExtraRole('dpo', 'orgA'), true);
    assert.equal(await cat.isAssignableExtraRole('org_admin', 'orgA'), false, 'org_admin is a main role only');
    assert.equal(await cat.isAssignableExtraRole('admin', 'orgA'), false);
    assert.equal(await cat.isAssignableExtraRole(RA, 'orgA'), true);
    assert.equal(await cat.isAssignableExtraRole(RB, 'orgA'), false);
    assert.equal(await cat.labelOf(RA, 'orgA'), 'Reviewers');
    assert.equal(await cat.labelOf(RA, 'orgB'), null);
    assert.equal(await cat.labelOf('dpo', 'orgA'), orgRoles.dpo.label);
    assert.equal(await cat.labelOf('nope', 'orgA'), null);
});

test('the custom roles of an organisation are memoised for the TTL and dropped on invalidate', async () => {
    let t = 0;
    const { cat, reads, rows } = make({ now: () => t, ttlMs: 30_000 });
    await cat.rolePermissionsInOrg(RA, 'orgA');
    await cat.rolePermissionsInOrg(RA, 'orgA');
    assert.deepEqual(reads, ['orgA']);
    rows.orgA = [];
    t = 30_001;
    assert.equal(await cat.rolePermissionsInOrg(RA, 'orgA'), null, 'read again after the TTL');
    rows.orgA = [{ id: RA, orgId: 'orgA', label: 'Back', permissions: ['use_apps'] }];
    assert.equal(await cat.rolePermissionsInOrg(RA, 'orgA'), null, 'still memoised');
    cat.invalidate();
    assert.deepEqual(await cat.rolePermissionsInOrg(RA, 'orgA'), ['use_apps']);
    assert.equal(reads.length, 3);
});

test('a store error propagates (the resolver fails closed on it)', async () => {
    const { cat } = make({ listCustomRoles: async () => { throw new Error('down'); } });
    await assert.rejects(cat.rolePermissionsInOrg(RA, 'orgA'), /down/);
    assert.deepEqual(await cat.rolePermissionsInOrg('dpo', 'orgA'), ['dpo'], 'a built-in role needs no custom-role read');
});
