const { test } = require('node:test');
const assert = require('node:assert/strict');
const { n8nFlow } = require('./n8n.mts');
const { InputError, MAX_ITEMS } = require('./read.mts');
const { validateDefinition } = require('../../validate');
const { execHttpRequest } = require('../../../core/automationRunner/execHttpRequest');

const link = node => ({ node, index: 0, type: 'main' });
const node = (name, type, parameters = {}) => ({ name, type: 'n8n-nodes-base.' + type, parameters });
const privateText = 'private payload for testing';

function workflow() {
    const nodes = [
        node('start', 'manualTrigger'),
        node('fields', 'set', { assignments: { assignments: [{ name: 'price', value: '={{ $json.amount }}' }] } }),
        node('if', 'if', { conditions: { conditions: [{ leftValue: '={{$json.price}}', operator: { type: 'number', operation: 'gte' }, rightValue: 25 }] } }),
        { ...node('write', 'httpRequest', { method: 'PUT', url: 'https://private.example.test/orders', body: privateText }), credentials: { auth: { name: privateText } } },
        node('custom', 'code', { jsCode: privateText }),
    ];
    const connections = {
        start: { main: [[link('fields')]] }, fields: { main: [[link('if')]] },
        if: { main: [[link('write')], [link('custom')]] },
    };
    return { name: privateText, nodes, connections, pinData: { result: privateText }, active: true };
}

test('preserves a single-item field assignment and numeric If branches without copying source strings or credentials', async () => {
    const output = n8nFlow(workflow(), 1);
    const { definition } = output.envelope.automation;
    assert.deepEqual(validateDefinition(definition).errors, []);
    assert.deepEqual(definition.steps.map(s => s.type), ['set', 'condition', 'http_request', 'stop_error']);
    assert.deepEqual(definition.steps[0].fields, { price: { kind: 'ref', path: 'trigger.output.amount' } });
    assert.equal(definition.steps[1].expr, 'steps.n2.output.price >= 25');
    assert.deepEqual(definition.edges.slice(-2), [
        { from: 'n3', to: 'n4', label: 'then' }, { from: 'n3', to: 'n5', label: 'else' },
    ]);
    assert.equal(definition.steps[2].method, 'PUT');
    assert.equal(definition.steps[2].url, 'https://');
    assert.equal(output.report.modules.length, 5);
    assert.equal(output.report.aiChecklist.length, 4);
    assert.ok(!JSON.stringify(output).includes('private'));
    for (const mode of ['live', 'dry_run']) {
        await assert.rejects(() => execHttpRequest(definition.steps[2], {}, {}, mode), /URL/);
    }
});

test('never reconnects around unresolved branches, unknown execution order or a disconnected node', () => {
    for (const mutate of [
        flow => { flow.connections.if.main[1].push(link('fields')); },
        flow => { flow.connections.if.main[1] = []; },
        flow => { flow.nodes[2].parameters.conditions.conditions[0].leftValue = '={{ $json.fn() }}'; },
        flow => { flow.nodes[1].parameters.assignments.assignments[0].name = 'constructor'; },
        flow => { flow.nodes[1].parameters.assignments.assignments[0].value = '={{ $json.authToken }}'; },
        flow => { flow.nodes[1].parameters.assignments.assignments[0].value = '={{ $env.hidden }}'; },
        flow => { flow.nodes[1].disabled = true; },
        flow => { flow.nodes[2].name = 'start'; },
    ]) {
        const flow = workflow();
        mutate(flow);
        const { report, envelope } = n8nFlow(flow, 1);
        assert.deepEqual(envelope.automation.definition.steps.map(s => s.type), ['stop_error']);
        assert.equal(report.modules.length, flow.nodes.length);
        assert.equal(report.counts.unsupported, flow.nodes.length);
        assert.ok(report.warnings.some(w => w.code === 'not_migrated'));
    }
    assert.throws(() => n8nFlow({ nodes: [] }, 1), InputError);
    assert.throws(() => n8nFlow({ nodes: Array(MAX_ITEMS + 1).fill({}) }, 1), InputError);
});

test('replaces external triggers with a manual start and accounts for unknown nodes', () => {
    const flow = workflow();
    flow.nodes[0] = node('start', 'webhook', { path: privateText });
    flow.nodes[4] = node('custom', privateText, { command: privateText });
    const { report, envelope } = n8nFlow(flow, 1);
    assert.equal(envelope.automation.definition.trigger.kind, 'manual');
    assert.equal(report.aiChecklist[0].stepId, null);
    assert.equal(report.modules[4].source, 'Other node');
    assert.ok(!JSON.stringify(report).includes(privateText));
});
