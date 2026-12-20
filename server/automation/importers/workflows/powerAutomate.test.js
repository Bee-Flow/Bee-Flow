const { test } = require('node:test');
const assert = require('node:assert/strict');
const { powerFlow } = require('./powerAutomate.mts');
const { InputError } = require('./read.mts');

const connector = { type: 'OpenApiConnection', inputs: { host: { apiId: '/providers/Microsoft.PowerApps/apis/shared_teams', connectionName: 'private value' } } };
const triggers = { button: { type: 'Request', kind: 'Button' } };

test('nested controls and non-success dependencies yield an explicit inventory, with connector names but no connection ids', () => {
    const doc = { triggers, actions: {
        setup: { type: 'Compose', inputs: 'private value' },
        test: { type: 'If', runAfter: { setup: ['Failed'] }, actions: { teams: connector },
            else: { actions: { patch: { type: 'Http', inputs: { method: 'PATCH' } } } } },
    } };
    const { report, envelope } = powerFlow(doc, 2);
    assert.equal(envelope.automation.definition.steps.length, 1);
    assert.equal(envelope.automation.definition.steps[0].type, 'stop_error');
    assert.deepEqual(report.modules.map(m => m.source), ['Request trigger', 'Compose', 'Condition', 'Microsoft Teams', 'HTTP PATCH']);
    assert.deepEqual(report.modules.map(m => m.after.map(d => d.id)), [[], ['a1'], ['a2'], ['a3'], ['a3']]);
    assert.match(report.modules[2].reason, /run-after/);
    assert.equal(report.connections[0].path, 'Microsoft Teams');
    assert.ok(!JSON.stringify(report).includes('private'));
});

test('a cycle cannot produce an executable graph, and a missing trigger is refused', () => {
    const actions = { one: { ...connector, runAfter: { two: ['Succeeded'] } }, two: { ...connector, runAfter: { one: ['Succeeded'] } } };
    const { report } = powerFlow({ triggers, actions }, 1);
    assert.equal(report.counts.unsupported, 3);
    assert.throws(() => powerFlow({ actions }, 1), InputError);
});
