'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { fitRequest, estimateInput } = require('./contextWindow.mts');
const { focusDraft, systemForPlan } = require('./contextPlan.mts');
const { modelMenu, nameOfTool, readToolGuide } = require('./toolGuide.mts');
const { TOOL_SCHEMAS } = require('../../../appStudio/builderTools');
const { requestRound } = require('./buildRound');
const { agentMenu } = require('./team/agentTools.mts');
const plan = { window: 128_000, inputLimit: 96_000, compact: false };
const sys = { role: 'system', content: 'Shared rules' };
const ask = { role: 'user', content: 'Only change the selected keyboard shortcut.' };

function withoutDescriptions(schema) {
    return JSON.parse(JSON.stringify(schema, (key, value) =>
        key === 'description' && typeof value === 'string' ? undefined : value));
}

test('the wire summaries keep every real input constraint and make complete instructions retrievable', () => {
    const original = JSON.stringify(TOOL_SCHEMAS);
    for (const level of ['summary', 'short', 'minimal']) {
        const tools = modelMenu(TOOL_SCHEMAS, level);
        assert.deepEqual(withoutDescriptions(tools), withoutDescriptions(TOOL_SCHEMAS));
        assert.ok(JSON.stringify(tools).length < original.length * 0.8);
        const names = tools.map(nameOfTool);
        assert.deepEqual(names, TOOL_SCHEMAS.map(nameOfTool));
        assert.match(tools.find(t => nameOfTool(t) === 'app_inspect_catalog').function.description, /tool:app_tool_name/);
        for (const item of TOOL_SCHEMAS) {
            const tool = item.function.name;
            const help = readToolGuide({ components: ['tool:' + tool] }, TOOL_SCHEMAS);
            assert.deepEqual(help, { tool, description: item.function.description, parameters: item.function.parameters });
        }
    }
    assert.equal(JSON.stringify(TOOL_SCHEMAS), original);
});

test('tool information is scoped to the role, including in an agent with a small menu', () => {
    const tools = agentMenu(TOOL_SCHEMAS, 'tests');
    const help = components => readToolGuide({ components }, tools);
    assert.ok(help(['tool:app_run_tests']).parameters);
    assert.ok(help(['tool:app_code_delete']).error);
    assert.ok(help(['tool:__proto__']).error);
    assert.ok(help(['tool:app_run_tests', 'tool:app_run_tests']).error);
    assert.equal(help(['button', 'topic:code']), null);
    assert.equal(readToolGuide({ steps: ['navigate'] }, tools), null);
});

test('no change to a default value, enum, description-named property or schema alias', () => {
    const field = { type: 'string', description: 'Help '.repeat(60), enum: ['a', 'b'], default: 'b' };
    const schema = {
        type: 'object', properties: { description: field }, required: ['description'],
        default: { description: 'A required text '.repeat(30) }, additionalProperties: false,
        anyOf: [{ properties: { field }, required: ['field'] }],
    };
    const tool = { type: 'function', function: { name: 'app_inspect_catalog', parameters: schema } };
    const { parameters } = modelMenu([tool], 'minimal')[0].function;
    assert.deepEqual(parameters.default, schema.default);
    assert.equal(parameters.properties.description.type, 'string');
    assert.deepEqual(parameters.anyOf[0].properties.field.enum, ['a', 'b']);
    assert.equal(parameters.additionalProperties, false);
});

test('a late selection in an oversized app survives and unrelated screens yield first', () => {
    const rows = ['[DRAFT STATE]', 'app Pro', 'screen first Home'];
    for (let i = 0; i < 2500; i++) rows.push('  cmp_' + i + ' a description of a long component');
    rows.push('screen scr_orders Orders', '  section sec_orders grid', '    cmp_target keyboard shortcut', 'actions:', '  act_focus');
    const text = rows.join('\n');
    const focused = focusDraft(text, plan, { screenId: 'scr_orders', nodeId: 'cmp_target', actionId: 'act_focus' });
    assert.ok(focused.startsWith('[DRAFT STATE]'));
    assert.match(focused, /screen scr_orders Orders\n  section sec_orders grid\n    cmp_target keyboard shortcut/);
    assert.match(focused, /act_focus/);
    assert.match(focused, /Partial draft/);
    assert.ok(focused.length < 24_500);
    assert.equal(focusDraft('small draft', plan), 'small draft');
});

function toolGroup(id, result) {
    return [
        { role: 'assistant', content: null, thinking: [{ signature: 'sig-' + id }],
            tool_calls: [1, 2].map(n => ({ id: id + n, function: { name: 'lookup', arguments: '{}' } })) },
        { role: 'tool', tool_call_id: id + '1', content: result },
        { role: 'tool', tool_call_id: id + '2', content: 'done' },
    ];
}

test('shed whole turns and tool groups, preserve the current ask, both latest results and signed reasoning', () => {
    const old = [{ role: 'user', content: 'First question' }, ...toolGroup('early', 'b'.repeat(5000))];
    const latest = toolGroup('latest', 'current version 17');
    const messages = [sys, ...old, ask, ...toolGroup('old', 'c'.repeat(6200)), ...latest];
    const before = structuredClone(messages);
    const input = fitRequest({ plan: { ...plan, window: 1700, inputLimit: 900 }, messages, requested: 8192, tools: [], anchor: 1 + old.length });
    assert.ok(input.ok);
    assert.deepEqual(input.messages, [sys, ask, ...latest]);
    assert.equal(input.info.removedHistory, 1);
    assert.equal(input.info.removedRounds, 1);
    assert.ok(input.info.estimatedInput + input.maxTokens < 1700);
    assert.deepEqual(messages, before);
});

test('a short window still offers the permitted read and edit tools during a rejected build', () => {
    const small = { window: 8192, inputLimit: 6144, compact: true };
    const messages = [{ role: 'system', content: systemForPlan(small, 'full') }, ask, ...toolGroup('build', 'build failed')];
    const req = { plan: small, requested: 8192, messages, tools: TOOL_SCHEMAS, anchor: 1, repairing: true };
    const retry = fitRequest(req);
    assert.ok(retry.ok);
    for (const name of ['app_code_read', 'app_code_edit', 'app_inspect_catalog']) {
        assert.ok(retry.tools.some(t => nameOfTool(t) === name), name);
    }
    const restricted = fitRequest({ ...req, tools: TOOL_SCHEMAS.filter(t => nameOfTool(t) !== 'app_code_edit') });
    assert.ok(!restricted.tools.some(t => nameOfTool(t) === 'app_code_edit'));
});

test('a short model window pages real tools and exposes the inspected name on the next call', () => {
    const small = { window: 8192, inputLimit: 6144, compact: true };
    const messages = [{ role: 'system', content: systemForPlan(small, 'full') }, ask];
    const req = { plan: small, requested: 8192, messages, tools: TOOL_SCHEMAS, anchor: 1 };
    const first = fitRequest(req);
    assert.ok(first.ok);
    assert.ok(first.tools.length < TOOL_SCHEMAS.length);
    const followup = fitRequest({ ...req, messages: [messages[0], { ...ask, content: 'Keep that action and show the total in euros.' }] });
    assert.deepEqual(followup.tools, first.tools, 'small changes in the question keep the same cacheable menu');
    assert.deepEqual(followup.messages[0], first.messages[0]);
    assert.ok(first.tools.some(t => nameOfTool(t) === 'app_inspect_catalog'));
    const missing = TOOL_SCHEMAS.find(t => !first.tools.some(a => nameOfTool(a) === nameOfTool(t)));
    assert.ok(missing);
    const name = nameOfTool(missing);
    assert.ok(first.messages[0].content.includes(name));
    const guide = readToolGuide({ components: ['tool:' + name] }, TOOL_SCHEMAS);
    const next = fitRequest({ ...req, opened: name, messages: [...messages, ...toolGroup('help', JSON.stringify(guide))] });
    assert.ok(next.ok);
    assert.ok(next.tools.some(t => nameOfTool(t) === name));
    assert.deepEqual(next.tools.find(t => nameOfTool(t) === name).function.parameters.required, missing.function.parameters.required);
    assert.ok(next.info.estimatedInput <= next.info.inputLimit);
    assert.equal(next.messages[1].content, ask.content);
});

test('over-budget requests cost no model call and send a localised recovery message', async () => {
    const events = [];
    const ctx = {
        userId: 'actor', modelId: 'short-window', draftWrap: {}, cfg: {}, locale: 'en', tier: {}, profile: {},
        messages: [sys, { role: 'user', content: 'next'.repeat(5000) }], tools: [],
        adapter: { stream: () => assert.fail('Provider must not be called') },
        contextPlan: { window: 4000, inputLimit: 2000, compact: true },
        send: (name, data) => events.push({ name, data }),
        sendError: (name, data) => events.push({ name, data }),
    };
    assert.equal(await requestRound(0, ctx, { roundMaxTokens: 8192 }), null);
    assert.deepEqual(events.map(e => e.name), ['context_window', 'context_full']);
    assert.match(events[1].data, /smaller request/);
    assert.ok(!JSON.stringify(events).includes('nextnext'));
});

test('image size is estimated separately from text, including for non-Latin input', () => {
    const image = { type: 'image_url', image_url: { url: 'data:image/png;base64,' + 'b'.repeat(120_000) } };
    assert.ok(estimateInput(image) < 4000);
    assert.ok(estimateInput(image) > 1024);
    assert.ok(estimateInput('取引先'.repeat(100)) > estimateInput('abc'.repeat(100)));
});

test('screen agents receive their sections and a navigation outline of other assignments', () => {
    const source = [
        '[DRAFT STATE]', 'app CRM', 'screen first Leads', '  section sec_other', '    cmp_lead name',
        'screen second Orders', '  section sec_target', '    cmp_order total',
        'screen third Shipments', '  section sec_ship', 'actions:', '  act_save', 'tables:', '  orders',
    ].join('\n');
    const worker = { ...plan, agentKind: 'build' };
    const focused = focusDraft(source, worker, null, ['second', 'third']);
    assert.match(focused, /screen first Leads \[navigation only/);
    assert.doesNotMatch(focused, /sec_other|cmp_lead/);
    for (const id of ['sec_target', 'sec_ship', 'cmp_order', 'act_save', 'orders']) assert.ok(focused.includes(id));
    assert.equal(focusDraft(source, worker), source, 'without a confirmed assignment no component is hidden');
    assert.equal(focusDraft(source, { ...plan, agentKind: 'tests' }, null, ['second']), source, 'cross-screen tests keep the full journey');
});

test('a late selection retains its own section and screen when hundreds of headings compete for space', () => {
    const lines = ['[DRAFT STATE]', 'app CRM'];
    for (let i = 0; i < 300; i += 1) lines.push('screen scr_' + i + ' Overview', '  section sec_' + i, '    cmp_12 textbox');
    lines.push('screen scr_last Summary', '  section sec_last', '    cmp_1 total');
    const tiny = { ...plan, inputLimit: 1600 };
    const digest = focusDraft(lines.join('\n'), tiny, { nodeId: 'cmp_1' });
    assert.match(digest, /screen scr_last Summary\n  section sec_last\n    cmp_1 total/);
    assert.doesNotMatch(digest, /cmp_12/);
});
