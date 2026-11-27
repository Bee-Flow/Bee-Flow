/**
 * auth/agentAccess.mts: who may change a colleague's unpublished draft.
 *
 * manage_agents covers every agent of the organisation, but a draft is still
 * its maker's work in progress: only an organisation admin or an agent admin
 * (by home role, or by the role marker held in the agent's organisation) may
 * change somebody else's draft. Everyone else holding manage_agents keeps the
 * published agents; create_agents alone changes only the caller's own agents.
 *
 * Run: cd server && node --test auth/agentAccess.draftRights.test.js
 */

'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { makeAgentAccess } = require('./agentAccess.mts');

const ROLES = () => ({ SystemRoles: { SUPER_ADMIN: 'admin' }, OrgRoles: { AGENT_EDITOR: 'agent_editor' } });

/** `held`: permission → organisations it is held in. */
function access({ held = { manage_agents: ['orgA'] }, user = { organizationId: 'orgA', orgRole: 'member' }, published = false } = {}) {
    return makeAgentAccess({
        getAgent: async () => null,
        getAgentViews: async () => null,
        getEffectiveUserId: (req) => req.session?.user?.id,
        resolvePermissionsByOrg: async () => ({ holds: (perm, orgId) => !!orgId && (held[perm] || []).includes(orgId) }),
        resolveUserOrgIds: async () => new Set(['orgA']),
        resolveUserGroups: async () => [],
        canSeePublished: () => published,
        getUser: async () => user,
        roles: ROLES,
        isOrgAdminRole: (role) => role === 'org_admin' || role === 'admin',
    });
}
const req = () => ({ session: { user: { id: 'me' } } });
const agent = (over = {}) => ({ id: 'a1', owner_id: 'colleague', organization_id: 'orgA', is_published: true, ...over });
const draft = (over = {}) => agent({ is_published: false, ...over });

test('a member holding manage_agents changes published agents, not a colleague\'s draft', async () => {
    const a = access();
    assert.equal(await a.gradeOf(req(), agent(), 'edit'), 'edit');
    assert.equal(await a.canModifyAgent(draft(), 'me', req()), false);
    assert.equal(await a.gradeOf(req(), draft()), null, 'a draft the caller may not change is not theirs to read either');
});

test('an organisation admin and an agent admin change a colleague\'s draft', async () => {
    for (const orgRole of ['org_admin', 'admin', 'agent_admin']) {
        const a = access({ user: { organizationId: 'orgA', orgRole } });
        assert.equal(await a.canModifyAgent(draft(), 'me', req()), true, orgRole);
    }
});

test('a home admin role counts in the home organisation only', async () => {
    for (const orgRole of ['org_admin', 'admin', 'agent_admin']) {
        const a = access({ user: { organizationId: 'orgB', orgRole } });
        assert.equal(await a.canModifyAgent(draft(), 'me', req()), false, orgRole);
        assert.equal(await a.canModifyAgent(agent(), 'me', req()), true, `${orgRole}: published agents stay reachable`);
    }
});

test('the admin role held in the agent\'s organisation through a group counts too', async () => {
    for (const marker of ['org_admin', 'agent_admin']) {
        const a = access({ held: { manage_agents: ['orgA'], [marker]: ['orgA'] } });
        assert.equal(await a.canModifyAgent(draft(), 'me', req()), true, marker);
    }
    const elsewhere = access({ held: { manage_agents: ['orgA'], agent_admin: ['orgB'] } });
    assert.equal(await elsewhere.canModifyAgent(draft(), 'me', req()), false, 'an admin role in another organisation does not count');
});

test('create_agents alone: the caller\'s own agents only', async () => {
    const a = access({ held: { create_agents: ['orgA'] } });
    assert.equal(await a.gradeOf(req(), draft({ owner_id: 'me' })), 'manage');
    assert.equal(await a.canModifyAgent(agent(), 'me', req()), false);
    assert.equal(await a.canModifyAgent(draft(), 'me', req()), false);
    const reader = access({ held: { create_agents: ['orgA'] }, published: true });
    assert.equal(await reader.gradeOf(req(), agent()), 'read', 'a published agent in the audience stays readable');
});
