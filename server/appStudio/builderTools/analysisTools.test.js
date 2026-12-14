'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { emptyDefinition } = require('../componentSpecs');
const { applyToolCall } = require('../builderTools');
const { validateAppDefinition } = require('../validate');
const { BUILDER_TURN_TOOLS } = require('./builderTurnRights.mts');
const { frameAppData } = require('../builderPrompt/appDataFrame.mts');
const { runOnce } = require('../mcpRunAction.mts');
const { buildToolList } = require('../mcpBuilder');
const { analysisRequest, stepFor } = require('./analysisRequest.mts');
const { executeDataStep } = require('../actionExecutor');

const fields = [
    ['name', 'text'], ['team', 'text'], ['day', 'date'], ['cost', 'number'], ['gain', 'number'],
].map(([key, type]) => ({ id: 'fld_' + key + '00', key, name: key, type }));
const dataModel = { modelVersion: 1, tables: [
    { id: 'tbl_ledger', key: 'ledger', name: 'Ledger', fields },
    { id: 'tbl_input0', key: 'input', layer: 'raw', fields },
] };
const draft = () => ({ def: emptyDefinition('Service'), dataModel, userId: 'owner', datasetIds: [] });
const budget = { kind: 'optimize', mode: 'budget', labelField: 'name', costField: 'cost' };
const examples = [
    { kind: 'forecast', valueField: 'cost' },
    { kind: 'predict', valueField: 'cost' },
    { kind: 'detect_anomalies', valueField: 'cost', groupField: 'team' },
    { ...budget, capacity: 100 },
    { kind: 'optimize', mode: 'assignment', costField: 'cost', resourceField: 'team' },
    { kind: 'optimize', mode: 'route', labelField: 'name', latitudeField: 'cost', longitudeField: 'gain', start: 'Start' },
];
const add = (d, args) => applyToolCall('app_add_analysis', { title: 'Result', buttonLabel: 'Calculate', ...args }, d);

test('the builder and MCP advertise preview and draft-only setup with distinct scopes', () => {
    const tools = buildToolList();
    for (const [name, read] of [['app_preview_analysis', true], ['app_add_analysis', false]]) {
        const tool = tools.find((t) => t.name === name);
        assert.equal(tool.annotations.readOnlyHint, read);
        assert.ok(tool.inputSchema.required.includes('appId'));
        assert.ok(tool.inputSchema.required.includes('analysis'));
        assert.ok(BUILDER_TURN_TOOLS.has(name));
    }
    assert.ok(frameAppData('app_preview_analysis', '{}').startsWith('<app-data'));
});

for (const analysis of examples) test('one assistant call wires a valid ' + (analysis.mode || analysis.kind) + ' panel on the signed-in page', async () => {
    const d = draft();
    const screen = d.def.screens[0];
    const out = await add(d, { analysis, where: { field: 'team', value: 'North' } });
    assert.ok(out.created, JSON.stringify(out));
    assert.deepEqual(validateAppDefinition(d.def, { dataModel }).errors, []);
    assert.equal(d.def.schemaVersion, 6, 'older Studio releases must refuse a panel they cannot read');
    assert.equal(d.def.screens[0].id, screen.id);
    assert.equal(d.def.screens[0].sections.length, 1);
    const [button, result] = d.def.screens[0].sections[0].children;
    assert.equal(button.onClick, out.actionId);
    assert.deepEqual(result.props.value, { kind: 'actionResult', actionId: out.actionId });
    const [step] = d.def.actions[out.actionId].steps;
    assert.equal(step.source.tableId, 'tbl_ledger');
    assert.equal(step.source.filter[0].field, 'team');
    assert.equal(step.kind, analysis.kind);
    if (step.kind === 'forecast') assert.equal(step.dateField, 'day');
    if (step.kind === 'predict') assert.deepEqual(step.features, ['gain']);
    if (step.mode === 'assignment') assert.equal(step.labelField, 'name');
    if (step.mode === 'budget') assert.equal(step.valueField, 'gain');
});

test('budget is a visitor input when omitted and the calculation reads the form, never a hard-coded zero', async () => {
    const d = draft();
    const out = await add(d, { analysis: budget, budgetLabel: 'Available funds' });
    assert.ok(out.inputs?.length, JSON.stringify(out));
    const [input] = out.inputs;
    const [form] = d.def.screens[0].sections[0].children;
    assert.equal(form.onSubmit, out.actionId);
    assert.equal(form.children[0].props.name, input.name);
    assert.equal(form.children[0].props.label, 'Available funds');
    const repeated = await add(d, { analysis: budget, budgetLabel: 'Available funds' });
    assert.equal(repeated.created, false);
    assert.equal(repeated.actionId, out.actionId);
    assert.deepEqual(repeated.inputs, out.inputs);
    const [step] = d.def.actions[out.actionId].steps;
    const rows = [{ name: 'A', cost: 5, gain: 8 }, { name: 'B', cost: 4, gain: 7 }];
    const run = (n) => executeDataStep({ id: 'app_1', userId: d.userId }, dataModel, { ...step, source: { kind: 'static', value: rows } }, { role: 'owner', viewerId: d.userId, formValues: { [input.name]: n } });
    const first = await run(7);
    assert.ok(first.ok, JSON.stringify(first));
    assert.equal(first.result.totalValue, 8);
    assert.equal((await run(9)).result.totalValue, 15);
    assert.equal((await run('')).code, 'analysis_input');
});

test('custom code gets a returning action without a panel. MCP dry runs compute locally and can use mocks', async () => {
    const d = draft();
    const before = structuredClone(d.def.screens);
    const created = await applyToolCall('app_add_analysis', { title: 'Choose', output: 'event', analysis: budget, dynamicInput: true }, d);
    assert.ok(created.returns, JSON.stringify(created));
    assert.deepEqual(d.def.screens, before);
    assert.equal(d.def.schemaVersion, 6, 'an action alone also needs version 6');
    const stored = d.def.actions[created.actionId];
    const repeat = await applyToolCall('app_add_analysis', { title: 'Choose', output: 'event', analysis: budget, dynamicInput: true }, d);
    assert.equal(repeat.actionId, created.actionId);
    assert.equal(repeat.created, false);
    assert.deepEqual(stored.resultShape, { type: 'json' });
    assert.equal(stored.steps[0].capacity.expr, 'value.budget');
    stored.steps[0].source = { kind: 'static', value: [{ name: 'A', cost: 3, gain: 15 }] };
    const run = async (value, mock = {}) => runOnce({ app: { id: 'app_1', userId: d.userId }, def: d.def, model: dataModel }, {
        actionId: created.actionId, userId: d.userId, dryRun: true, chargeUpFront: false, scope: { value }, mock,
    });
    const { report } = await run({ budget: 4 });
    assert.ok(report.ok, JSON.stringify(report));
    assert.equal(report.free, true);
    assert.equal(report.steps[0].result.totalValue, 15);
    assert.equal((await run({ budget: 1 })).report.steps[0].result.totalValue, 0);
    const mocked = await run({}, { 'steps[0]': { totalValue: 99 } });
    assert.equal(mocked.report.mocked, 1);
    assert.equal(mocked.report.steps[0].result.totalValue, 99);
    assert.equal((await run({})).report.ok, false);
});

test('the builder can make its own scenario form from the model with no fixed trial values', async () => {
    const d = draft();
    const args = { analysis: examples[1], dynamicInput: true };
    const out = await add(d, args);
    assert.ok(out.inputs?.length, JSON.stringify(out));
    const [input] = out.inputs;
    assert.equal(input.label, 'gain');
    const [step] = d.def.actions[out.actionId].steps;
    assert.equal(step.scenario.kind, 'formula');
    const rows = Array.from({ length: 20 }, (_, i) => ({ cost: i * 2 + 1, gain: i }));
    const run = (n) => executeDataStep({ id: 'app_2', userId: d.userId }, dataModel, { ...step, source: { kind: 'static', value: rows } },
        { role: 'owner', viewerId: d.userId, formValues: { [input.name]: n, ignored: 500 } });
    const first = await run(9);
    assert.ok(first.ok, JSON.stringify(first));
    assert.ok(Math.abs(first.result.rows[0].value - 19) < 0.01);
    assert.equal(first.result.rows[0].outsideRange, false);
    assert.equal((await run(20)).result.rows[0].outsideRange, true);
    assert.equal((await add(d, args)).actionId, out.actionId);
});

test('prediction events accept only the selected inputs and never store a trial scenario', () => {
    const step = stepFor(analysisRequest(dataModel, { title: 'Estimate', output: 'event', dynamicInput: true, analysis: examples[1] }, true));
    assert.deepEqual(step.scenario, { kind: 'formula', expr: 'value.inputs' });
    assert.throws(() => analysisRequest(dataModel, { title: 'Not both', output: 'event', dynamicInput: true, analysis: { ...budget, capacity: 5 } }, true), { code: 'analysis_dynamic' });
});

test('a refused call leaves no loose action, no partial screen and no guessed target', async () => {
    const d = draft();
    for (const args of [
        { analysis: { kind: 'predict' } }, { analysis: examples[0], tableId: 'input' },
        { analysis: { ...examples[0], valueField: 'missing' } }, { analysis: examples[3], screenId: 'scr_absent' },
        { analysis: examples[3], where: { field: 'invalid', value: 1 } }, { analysis: examples[0], output: 'event' },
    ]) {
        const before = d.def;
        assert.ok((await add(d, args)).error);
        assert.equal(d.def, before);
    }
    for (const fullCode of [true, false]) {
        const instance = draft();
        if (fullCode) instance.def.screens[0].kind = 'code';
        else instance.def.publicAccess = { screenIds: [instance.def.homeScreenId] };
        const before = structuredClone(instance.def);
        assert.equal((await add(instance, { analysis: examples[0] })).code, 'analysis_screen');
        assert.deepEqual(instance.def, before);
    }
});

test('a panel that would exceed the section limit cannot leave a detached action', async () => {
    const d = draft();
    const { LIMITS } = require('../componentSpecs');
    const page = d.def.screens[0];
    page.sections = Array.from({ length: LIMITS.MAX_SECTIONS_PER_SCREEN }, (_, i) => ({ id: 'sec_full' + i, children: [] }));
    const before = structuredClone(d.def);
    const result = await add(d, { analysis: examples[0] });
    assert.ok(result.error);
    assert.deepEqual(d.def, before);
});
