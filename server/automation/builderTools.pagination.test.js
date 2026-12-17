'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { TOOL_SCHEMAS } = require('./builderTools/schemas');
const { applyAddAction } = require('./builderTools/stepBuilders');
const { applyUpdateStep } = require('./builderTools/stepEditing');
const { checkIntegrationAction } = require('./validate/stepRules/integrationRules');

const draft = () => ({ trigger: { id: 'start', type: 'trigger', kind: 'manual' }, steps: [], edges: [] });
const args = { tool: 'nmbrs_list_employees', inputs: { companyId: { kind: 'literal', value: 'sample' } } };

test('add and patch opt into reading all pages and can restore one page', () => {
    const schema = TOOL_SCHEMAS.find(t => t.function.name === 'builder_add_action');
    assert.deepEqual(schema.function.parameters.properties.pagination.enum, ['all']);
    const graph = draft();
    const single = applyAddAction(graph, args, {});
    assert.ok(!('pagination' in single.added));
    const { added } = applyAddAction(graph, { ...args, pagination: 'all' }, {});
    assert.equal(added.pagination, 'all');
    assert.ok(applyAddAction(graph, { ...args, pagination: 'all' }, {}).error);
    const patch = fields => applyUpdateStep(graph, { stepId: added.id, patch: fields }, {});
    for (const invalid of [{ pagination: 'other' }, { askOnce: true }, { tool: 'gmail_search' },
        { inputs: { offset: { kind: 'literal', value: 1 } } }]) {
        assert.ok(patch(invalid).error);
        assert.deepEqual(graph.steps.at(-1), added);
    }
    assert.ok(patch({ pagination: null }).updated);
    assert.ok(!('pagination' in graph.steps.at(-1)));
    assert.ok(patch({ pagination: 'all' }).updated);
    assert.equal(graph.steps.at(-1).pagination, 'all');
});

test('both builder and validator reject unsupported pagination modes, tools or dynamic offsets', () => {
    for (const fields of [{ pagination: true }, { tool: 'gmail_send_email' }, { tool: 'nmbrs_list_companies' },
        { inputs: { offset: { kind: 'ref', path: 'trigger.output.offset' } } }]) {
        const bad = { ...args, pagination: 'all', ...fields };
        const graph = draft();
        assert.ok(applyAddAction(graph, bad, {}).error);
        assert.deepEqual(graph.steps, []);
        const issues = [];
        checkIntegrationAction({ pushE: issue => issues.push(issue) }, { ...bad, type: 'integration_action' }, 'steps.0');
        assert.equal(issues[0]?.code, 'integration_action.pagination');
    }
});

test('batch deduplication distinguishes the same action reading one page and all pages', async () => {
    const { applyToolCall } = require('./builderTools');
    const wrap = { def: draft(), userId: 'owner', _resultDetail: 'full' };
    const add = spec => applyToolCall('builder_add_steps', { steps: [{ type: 'integration_action', spec }] }, wrap);
    assert.ok(!(await add(args)).error);
    const all = { ...args, pagination: 'all' };
    const result = await add(all);
    assert.ok(!result.error, result.error);
    assert.deepEqual(wrap.def.steps.map(s => s.pagination), [undefined, 'all']);
    const again = await add(all);
    assert.equal(again.added[0].reused, true);
    assert.equal(again.added[0].id, wrap.def.steps[1].id);
});
