/**
 * usecases/agents/agentBuildRights.mts: either agent right opens the builder, and
 * the builder's list reduces a row the caller cannot reach to name and owner.
 *
 * Run: cd server && node --test usecases/agents/agentBuildRights.test.js
 */

'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { AGENT_BUILD_PERMISSIONS, buildsAgentsIn, projectUnreachable, ownerLabel } = require('./agentBuildRights.mts');

const heldIn = (map) => ({ holds: (perm, orgId) => (map[perm] || []).includes(orgId) });

test('either right opens the builder, held in the organisation itself', () => {
    assert.deepEqual([...AGENT_BUILD_PERMISSIONS].sort(), ['create_agents', 'manage_agents']);
    assert.equal(buildsAgentsIn(heldIn({ create_agents: ['orgA'] }), 'orgA'), true);
    assert.equal(buildsAgentsIn(heldIn({ manage_agents: ['orgA'] }), 'orgA'), true);
    assert.equal(buildsAgentsIn(heldIn({ create_agents: ['orgB'] }), 'orgA'), false);
    assert.equal(buildsAgentsIn(heldIn({ use_apps: ['orgA'] }), 'orgA'), false);
    assert.equal(buildsAgentsIn(null, 'orgA'), false);
    assert.equal(buildsAgentsIn(heldIn({ create_agents: ['orgA'] }), null), false);
});

const FULL = {
    id: 'd1', name: 'Contract draft', owner_id: 'colleague', organization_id: 'orgA', organizationId: 'orgA', organizationName: 'Acme',
    is_published: 0, can_edit: false, system_prompt: 'secret instructions', persona: { tone: 'x' },
    config: { knowledge_base_ids: ['kb1'] }, tools: [{ componentId: 'mail' }], stats: { conversationCount: 3 }, grounding: { verdict: 'grounded' },
};

test('a row the caller can neither change nor read keeps only name and owner', async () => {
    const out = await projectUnreachable([FULL], {
        canRead: async () => false,
        owners: async (ids) => ids.map((id) => ({ id, displayName: 'Sam Colleague', username: 'sam@acme.example' })),
    });
    assert.deepEqual(out, [{
        id: 'd1', name: 'Contract draft', owner_id: 'colleague', owner_name: 'Sam Colleague',
        organization_id: 'orgA', organizationId: 'orgA', organizationName: 'Acme',
        is_published: false, can_edit: false, restricted: true,
    }]);
});

test('rows the caller may change or read stay whole, in order', async () => {
    const own = { ...FULL, id: 'o1', owner_id: 'me', can_edit: true };
    const readable = { ...FULL, id: 'p1', is_published: 1 };
    let ownerReads = 0;
    const out = await projectUnreachable([own, FULL, readable], {
        canRead: async (row) => row.id === 'p1',
        owners: async (ids) => { ownerReads++; return ids.map((id) => ({ id, displayName: '' , username: 'sam' })); },
    });
    assert.strictEqual(out[0], own);
    assert.equal(out[1].restricted, true);
    assert.equal(out[1].owner_name, 'sam');
    assert.strictEqual(out[2], readable);
    assert.equal(ownerReads, 1, 'the owners are read once, for the projected rows only');
});

test('a failed owner read or read check narrows, never widens', async () => {
    const errors = [];
    const out = await projectUnreachable([FULL], {
        canRead: async () => { throw new Error('down'); },
        owners: async () => { throw new Error('down'); },
        onOwnerError: (e) => errors.push(e),
    });
    assert.equal(out[0].restricted, true);
    assert.equal(out[0].owner_name, null);
    assert.equal(errors.length, 1);
});

test('an e-mail address is never shown as the owner name', () => {
    assert.equal(ownerLabel({ id: 'u', displayName: '  ', username: 'sam@acme.example' }), null);
    assert.equal(ownerLabel({ id: 'u', displayName: 'Sam', username: 'sam@acme.example' }), 'Sam');
    assert.equal(ownerLabel(null), null);
});
