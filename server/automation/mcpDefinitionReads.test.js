'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { makeAccess } = require('./mcpRunReadAccess');
const { makeReads } = require('./mcpDefinitionReads.mts');
const { buildToolList } = require('./mcpBuilder');

function reader(definition, orgs = ['one']) {
    const row = { userId: 'owner', organizationId: 'one', id: 'a', version: 1, definition };
    const call = makeReads(makeAccess({
        store: { getAutomation: async id => id === row.id ? row : null },
        getUser: async () => ({ organizationId: 'one' }),
        resolveOrgs: async () => ({ primary: 'one', all: orgs }),
    }));
    return (args = {}, userId = 'owner') => call(args.stepId ? 'builder_get_step' : 'automations_get_definition',
        { automationId: 'a', ...args }, { userId });
}

test('reads require ownership and current org access, even for a single step', async () => {
    const advertised = buildToolList();
    for (const name of ['automations_get_definition', 'builder_get_step']) {
        assert.equal(advertised.find(t => t.name === name).annotations.readOnlyHint, true);
    }
    for (const args of [{}, { stepId: 's' }]) {
        const denied = await reader({})(args, 'viewer');
        assert.equal(denied.code, 'not_found');
        assert.deepEqual(await reader({}, ['other'])(args), denied);
        assert.deepEqual(await reader({})({ ...args, automationId: 'absent' }), denied);
    }
});

test('read the editable graph without credentials, captured inputs or pinned values', async () => {
    const literal = 'private-example';
    const graph = {
        trigger: { id: 'start', pinnedOutput: literal }, manualTriggerPayload: literal,
        layers: { sub: { steps: [{ id: 'inner', type: 'code', code: 'return inputs.value;', pinnedOutput: literal }] } },
        steps: [
            { id: 'request', type: 'http_request', auth: { connectionId: literal },
                headers: { Authorization: literal, Cookie: literal }, url: 'https://example.invalid/?token=' + literal,
                query: { items: [{ key: 'password', value: literal }, { key: 'key', value: literal }, { key: 'cookie', value: literal }] } },
            { id: 'do', type: 'code', code: 'const token = "' + literal + '"; return 1;', testFixtures: [literal] },
        ],
    };
    const original = structuredClone(graph);
    const read = reader(graph);
    const saved = await read();
    assert.ok(saved.redacted > 0);
    assert.ok(!JSON.stringify(saved).includes(literal));
    assert.deepEqual(graph, original);
    assert.equal((await read({ stepId: 'inner', layerKey: 'sub' })).step.code, 'return inputs.value;');
    assert.ok((await read({ stepId: 'inner' })).error);
    assert.ok((await read({ stepId: 'do', layerKey: '__proto__' })).error);
    assert.ok(!JSON.stringify(await read({ stepId: 'request' })).includes(literal));
});

test('nested steps, trigger and labelled edges are returned in the selected graph', async () => {
    const edge = { from: 'start', to: 'loop', label: 'next' };
    const graph = { trigger: { id: 'start' }, edges: [edge], steps: [
        { type: 'loop', id: 'loop', body: [{ id: 'task', type: 'code', code: 'return 2;', inputs: { maxTokens: 512 } }] },
    ] };
    const read = reader(graph);
    assert.deepEqual((await read({ stepId: 'loop' })).incoming, [edge]);
    assert.deepEqual((await read({ stepId: 'start' })).outgoing, [edge]);
    assert.deepEqual((await read({ stepId: 'task' })).step, graph.steps[0].body[0]);
});

test('chunking reconstructs the complete source and rejects mixed revisions', async () => {
    const graph = { steps: [{ id: 's', code: '/* 🌲 */\n'.repeat(12000) }] };
    const read = reader(graph);
    const first = await read();
    assert.ok(first.nextOffset);
    let json = first.chunk;
    let offset = first.nextOffset;
    while (offset !== null) {
        const part = await read({ offset, revision: first.revision });
        json += part.chunk;
        offset = part.nextOffset;
    }
    assert.deepEqual(JSON.parse(json).definition, graph);
    graph.steps[0].code = 'return 3';
    assert.equal((await read({ offset: first.nextOffset, revision: first.revision })).code, 'automation_changed');
});

test('the MCP dispatcher reads the saved definition without saving or starting a run', async t => {
    const { callTool } = require('./mcpBuilder');
    const store = require('../stores/automationStore');
    const step = { id: 'calc', type: 'code', code: 'return inputs.value;', inputs: { value: { kind: 'ref', path: 'trigger.output.value' } } };
    t.mock.method(store, 'getAutomation', async id => ({
        id, userId: 'owner', organizationId: 'org', definition: { steps: [step] },
    }));
    t.mock.method(require('../stores/userStore'), 'getUser', async () => ({ organizationId: 'org' }));
    t.mock.method(require('../auth/mcpAccess/orgResolve'), 'resolveMcpOrgs', async () => ({ primary: 'org', all: ['org'] }));
    const call = (name, args) => callTool(name, { automationId: 'example', ...args }, { userId: 'owner' });
    const full = await call('automations_get_definition');
    assert.deepEqual(full.result.definition.steps, [step]);
    const one = await call('builder_get_step', { stepId: 'calc' });
    assert.deepEqual(one.result.step, step);
    assert.equal(one.result.revision, full.result.revision);
    assert.ok((await call('builder_get_step')).result.error);
});
