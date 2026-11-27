/**
 * What the agent hears back after it started an automation: done, failed with
 * the reason and a next step, waiting, or a confirmation still to give. And who
 * may start an automation that runs on the asker's own connections.
 *
 * Run: node --test automation/agentCallableTools.outcome.test.js
 */

const { test } = require('node:test');
const assert = require('node:assert');

const storePath = require.resolve('../stores/automationStore');
const fakeStore = {
    automations: [],
    bindings: [],
    getAutomation: async (id) => fakeStore.automations.find(a => a.id === id) || null,
    listAutomationsBoundToAgent: async () => [],
    hasAgentBinding: async (automationId, agentId) => fakeStore.bindings.some(([a, g]) => a === automationId && g === agentId),
};
require.cache[storePath] = { id: storePath, filename: storePath, loaded: true, exports: fakeStore };

const { dispatchAgentCallableTool, dispatchAgentCallableByName } = require('./agentCallableTools');
const { agentCallResultOf } = require('./agentCallResult.mts');
const realBinding = require('./agentBinding');

const agents = { agt_1: { id: 'agt_1', owner_id: 'owner', is_published: 1 } };
const world = {
    agentStore: { getForRuntime: async (id) => agents[id] || null },
    userStore: { getUser: async (id) => ({ id, organizationId: 'org_1', groups: [] }) },
};

function flow({ definition = {}, ...over } = {}) {
    return {
        id: 'auto_1', userId: 'owner', organizationId: 'org_1', title: 'Escalate', isActive: true,
        definition: { trigger: { kind: 'agent_call', toolName: 'escalate' }, ...definition },
        ...over,
    };
}

function depsWith({ row, notice = { applies: false, seen: false, providers: [], destinations: [], items: [] }, agentUsers = [], shares = [] }) {
    const runs = [];
    return {
        runs,
        deps: {
            ...world,
            automationStore: fakeStore,
            // The agent's users: who may use agt_1 besides its owner.
            agentBinding: { ...realBinding, ownerMayUseAgent: async (userId) => userId === 'owner' || agentUsers.includes(userId) },
            automationAccess: { canAccessAutomation: async (_a, userId) => shares.includes(userId) },
            describeNotice: async () => notice,
            automationRunner: { executeAutomation: async (a, opts) => { runs.push(opts); return row; } },
        },
    };
}

function reset(a) {
    fakeStore.automations = [a];
    fakeStore.bindings = [['auto_1', 'agt_1']];
}

const ask = (who) => ({ userId: who, askerUserId: who, agentId: 'agt_1', conversationId: 'c1' });

test('a failed run reaches the agent as failed, with the reason and one next step', async () => {
    reset(flow());
    const { deps } = depsWith({ row: { status: 'error', summary: 'Failed: the IT desk address bounced. Check the address.', errorClass: 'IntegrationError' } });
    const out = await dispatchAgentCallableTool({ id: 'auto_1' }, {}, ask('colleague'), deps);
    assert.strictEqual(out.status, 'failed');
    assert.strictEqual(out.reason, 'the IT desk address bounced. Check the address.');
    assert.strictEqual(out.code, 'IntegrationError');
    assert.ok(out.nextStep.length > 0);
    assert.match(out.tellUser, /one sentence/);
});

test('a refusal before step 1 for a missing connection offers the Connect button', async () => {
    reset(flow());
    const { deps } = depsWith({ row: { status: 'error', summary: 'Failed: Connect Microsoft first.', errorClass: 'caller_not_connected', refusal: { provider: 'microsoft' } } });
    const out = await dispatchAgentCallableTool({ id: 'auto_1' }, {}, ask('colleague'), deps);
    assert.strictEqual(out.status, 'failed');
    assert.deepStrictEqual(out.connect, { provider: 'microsoft' });
    assert.match(out.nextStep, /Connect/);
});

test('a run that pauses for an approval says what it waits on', async () => {
    reset(flow());
    const { deps } = depsWith({ row: { status: 'awaiting_approval', outcome: { code: 'waiting_approval', text: 'Waiting for approval from Anna' } } });
    const out = await dispatchAgentCallableTool({ id: 'auto_1' }, {}, ask('colleague'), deps);
    assert.deepStrictEqual({ status: out.status, waitingFor: out.waitingFor }, { status: 'waiting', waitingFor: 'Waiting for approval from Anna' });
});

test('a finished run carries its outcome sentence and the final output', () => {
    const out = agentCallResultOf({ status: 'success', outcome: { text: 'Sent: ticket 42' }, lastOutput: { id: 42 } });
    assert.deepStrictEqual({ status: out.status, outcome: out.outcome, result: out.result }, { status: 'done', outcome: 'Sent: ticket 42', result: { id: 42 } });
    assert.strictEqual(agentCallResultOf(null).status, 'failed');
});

test('a refused start by name is a failed answer that still carries error and code', async () => {
    reset(flow({ isActive: false }));
    const { deps } = depsWith({ row: null });
    deps.automationStore = { ...fakeStore, listAutomationsBoundToAgent: async () => [flow({ isActive: false })] };
    const out = await dispatchAgentCallableByName('escalate', {}, ask('colleague'), deps);
    assert.strictEqual(out.result.status, 'failed');
    assert.strictEqual(out.result.code, 'automation_inactive');
    assert.match(out.result.error, /not active/);
});

const callerFlow = () => flow({ definition: { runPolicy: { connections: 'caller' } } });

test('own-account mode: who may use the agent may start it, without a share on the automation', async () => {
    reset(callerFlow());
    const { deps, runs } = depsWith({ row: { status: 'success' }, agentUsers: ['colleague'], notice: { applies: true, seen: true, providers: ['Microsoft'], destinations: [], items: ['app:microsoft'] } });
    const out = await dispatchAgentCallableTool({ id: 'auto_1' }, {}, ask('colleague'), deps);
    assert.strictEqual(out.status, 'done');
    assert.strictEqual(runs[0].startedByUserId, 'colleague');
});

test('own-account mode: someone who may not use the agent and has no share is refused', async () => {
    reset(callerFlow());
    const { deps, runs } = depsWith({ row: { status: 'success' } });
    await assert.rejects(() => dispatchAgentCallableTool({ id: 'auto_1' }, {}, ask('stranger'), deps), (e) => e.code === 'automation_forbidden');
    assert.strictEqual(runs.length, 0);
});

test('own-account mode: before the person confirmed, nothing runs and the agent gets the card to show', async () => {
    reset(callerFlow());
    const notice = { applies: true, seen: false, providers: ['Microsoft'], destinations: [], items: ['app:microsoft'] };
    const { deps, runs } = depsWith({ row: { status: 'success' }, agentUsers: ['colleague'], notice });
    const out = await dispatchAgentCallableTool({ id: 'auto_1' }, {}, ask('colleague'), deps);
    assert.strictEqual(out.status, 'needs_confirmation');
    assert.deepStrictEqual(out.notice, { automationId: 'auto_1', agentId: 'agt_1', apps: ['Microsoft'], destinations: [], items: ['app:microsoft'] });
    assert.match(out.tellUser, /Microsoft/);
    assert.strictEqual(runs.length, 0, 'nothing ran');
});
