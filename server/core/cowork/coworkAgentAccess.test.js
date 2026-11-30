const { test } = require('node:test');
const assert = require('node:assert');
const { canRunCoworkAgent } = require('./coworkAgentAccess.mts');

// The chat rule is handed in: what it answers is auth/agentAccess's own tests.
function rule(answer) {
    const asked = [];
    return {
        asked,
        async canChatAgent(agent, userId, req) { asked.push({ agent: agent.id, userId, sessionUser: req.session.user.id }); return answer; },
    };
}

test('the owner may always run their own agent, without asking the chat rule', async () => {
    const r = rule(false);
    assert.strictEqual(await canRunCoworkAgent({ id: 'a1', owner_id: 'u1', is_published: false }, 'u1', r), true);
    assert.deepStrictEqual(r.asked, []);
});

test('an agent shared with the person (the chat audience) may be run by them', async () => {
    const r = rule(true);
    assert.strictEqual(await canRunCoworkAgent({ id: 'a1', owner_id: 'owner', is_published: true }, 'u2', r), true);
    assert.deepStrictEqual(r.asked, [{ agent: 'a1', userId: 'u2', sessionUser: 'u2' }]);
});

test('someone outside the chat audience is refused', async () => {
    assert.strictEqual(await canRunCoworkAgent({ id: 'a1', owner_id: 'owner', is_published: true }, 'u2', rule(false)), false);
});

test('a failing lookup refuses rather than grants', async () => {
    const broken = { async canChatAgent() { throw new Error('db down'); } };
    assert.strictEqual(await canRunCoworkAgent({ id: 'a1', owner_id: 'owner' }, 'u2', broken), false);
});

test('no agent or no user is refused', async () => {
    assert.strictEqual(await canRunCoworkAgent(null, 'u1', rule(true)), false);
    assert.strictEqual(await canRunCoworkAgent({ id: 'a1', owner_id: '' }, '', rule(true)), false);
});

test('compose is offered every agent the person may run: their own and the ones shared with them, never a system agent', async () => {
    const { coworkAgentsFor } = require('./coworkAgentAccess.mts');
    const agents = await coworkAgentsFor('u1', {
        getAgents: async () => [{ id: 'mine', owner_id: 'u1', name: 'Mine', description: 'd' }, { id: 'sys', owner_id: 'system', name: 'System' }],
        getPublished: async () => [{ id: 'shared', owner_id: 'u2', name: 'Contract reviewer', config: { description: 'Reviews contracts' } }, { id: 'other-group', owner_id: 'u3', name: 'Not for you' }, { id: 'mine', owner_id: 'u1', name: 'Mine' }],
        canRun: async (agent) => agent.id !== 'other-group',
    });
    assert.deepStrictEqual(agents, [
        { id: 'mine', name: 'Mine', description: 'd' },
        { id: 'shared', name: 'Contract reviewer', description: 'Reviews contracts' },
    ]);
});

test('a failing lookup of shared agents still offers the own ones', async () => {
    const { coworkAgentsFor } = require('./coworkAgentAccess.mts');
    const agents = await coworkAgentsFor('u1', {
        getAgents: async () => [{ id: 'mine', owner_id: 'u1', name: 'Mine' }],
        getPublished: async () => { throw new Error('db gone'); },
        canRun: async () => true,
    });
    assert.deepStrictEqual(agents.map((a) => a.id), ['mine']);
});
