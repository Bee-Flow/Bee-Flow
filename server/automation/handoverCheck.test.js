const { test } = require('node:test');
const assert = require('node:assert/strict');
const { inspectHandover } = require('./handoverCheck.mts');

const ctx = { owner: 'new', previousOwner: 'old', orgId: 'org', groups: ['g1'] };
const withAuth = (id, connectionId) => ({ id, type: 'http_request', auth: { connectionId } });

test('checks only the new owner, using runtime grants and saved HTTP auth without reading secrets', async () => {
    const seen = [];
    const result = await inspectHandover({
        steps: [
            withAuth('req', 'one'), withAuth('other', 'missing'), withAuth('wrong_type', 'foreign'),
            { type: 'parallel', branches: [[withAuth('dup', 'one')], [withAuth('borrowed', 'lent')]] },
        ],
        layers: { layer: { steps: [withAuth('outage', 'offline')] } },
    }, ctx, {
        authorize: async input => {
            seen.push(input);
            if (input.connectionId === 'offline') throw new Error('confidential diagnostic');
            return {
                ok: input.connectionId !== 'missing',
                connection: {
                    provider: input.connectionId === 'foreign' ? 'drive' : 'http',
                    ownerUserId: input.connectionId === 'lent' ? 'old' : 'new',
                    label: 'confidential label',
                },
            };
        },
    });
    assert.equal(seen.length, 5);
    assert.deepEqual(seen[0], { connectionId: 'one', runningUserId: 'new', runningUserOrgId: 'org', runningUserGroups: ['g1'] });
    assert.deepEqual(result, { callerConnections: false, checks: [
        { kind: 'http', step: 'req', status: 'available' },
        { kind: 'http', step: 'other', status: 'missing' },
        { kind: 'http', step: 'wrong_type', status: 'missing' },
        { kind: 'http', step: 'dup', status: 'available' },
        { kind: 'http', step: 'borrowed', status: 'previous_owner' },
        { kind: 'http', step: 'layer/outage', status: 'unknown' },
    ] });
});

test('scopes actions, agents and all trigger checks to the candidate including caller-mode system starts', async () => {
    const result = await inspectHandover({
        runPolicy: { connections: 'caller' },
        trigger: { kind: 'app_event' }, triggers: [{ kind: 'app_event' }],
        steps: [
            { id: 'tool', type: 'integration_action', tool: 'connected' },
            { id: 'agent', type: 'ai_step', agentId: 'hidden' },
            { id: 'script', type: 'code', allowedTools: ['connected', 'missing'] },
            { id: 'external', type: 'call_block' },
        ],
    }, ctx, {
        catalog: async (_, identity) => {
            assert.deepEqual(identity, { owner: 'new', orgId: 'org', ownSession: null });
            return { availableTools: new Set(['connected']), eventErrors: [{ path: 'triggers[0].appEvent.event' }] };
        },
        agents: async (_, owner) => {
            assert.equal(owner, 'new');
            return new Set();
        },
    });
    assert.deepEqual(result, { callerConnections: true, checks: [
        { kind: 'event', step: '1', status: 'available' },
        { kind: 'event', step: '2', status: 'missing' },
        { kind: 'action', step: 'tool', status: 'available' },
        { kind: 'agent', step: 'agent', status: 'missing' },
        { kind: 'action', step: 'script', status: 'missing' },
        { kind: 'block', step: 'external', status: 'unknown' },
    ] });
});

test('a failed catalogue lookup can never pass as a successful preflight', async () => {
    const unavailable = async () => { throw new Error('confidential diagnostic'); };
    const result = await inspectHandover({
        trigger: { kind: 'app_event' },
        steps: [{ type: 'ai_step', agentId: 'one' }, { type: 'integration_action', tool: 'two' }],
    }, ctx, { agents: unavailable, catalog: unavailable });
    assert.deepEqual(result.checks.map(item => item.status), ['unknown', 'unknown', 'unknown']);
    assert.equal(JSON.stringify(result).includes('confidential'), false);
});
