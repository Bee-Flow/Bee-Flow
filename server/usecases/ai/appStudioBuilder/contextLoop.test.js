'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { TOOL_SCHEMAS } = require('../../../appStudio/builderTools');
const { emptyDefinition } = require('../../../appStudio/componentSpecs');
const { systemForPlan } = require('./contextPlan.mts');
const { runBuildLoop } = require('../../../routes/ai/appStudioBuilder/buildLoop');

const nameOf = tool => tool.function.name;
const tool = name => TOOL_SCHEMAS.find(item => nameOf(item) === name);
const call = (id, name, input) => ({ id, name, input });
const withoutDescriptions = value => JSON.parse(JSON.stringify(value, (key, item) =>
    key === 'description' && typeof item === 'string' ? undefined : item));

function makeContext(adapter, tools = TOOL_SCHEMAS) {
    const contextPlan = { window: 8192, inputLimit: 6144, compact: true };
    const messages = [
        { role: 'system', content: systemForPlan(contextPlan, 'core') },
        { role: 'user', content: 'Please inspect the available operations before making any change.' },
    ];
    const events = [];
    const ctx = {
        res: { writableEnded: false },
        iterationBudget: 4,
        profile: { temperature: 0.1, forceFirstToolCall: false },
        tier: { maxTokens: 8192, reasoningEffort: 'none', reasoningSummary: false },
        adapter,
        cfg: { providerType: 'openai-compatible', apiKey: 'offline', url: 'http://offline.test' },
        modelId: 'offline-8192',
        userId: 'test-user',
        clientAbort: new AbortController(),
        draftWrap: { appId: 'offline-app', orgId: null, def: emptyDefinition('Offline'), dataModel: {}, datasetIds: [] },
        messages,
        tools,
        toolNameSet: new Set(tools.map(nameOf)),
        usageTotals: { inputTokens: 0, outputTokens: 0 },
        proseParts: [],
        approvedPlanForTurn: null,
        writeCheckpoint: async () => {},
        send: (name, data) => events.push({ name, data }),
        sendError: (name, data) => assert.fail(`unexpected ${name}: ${data}`),
        contextPlan,
    };
    return { ctx, events };
}

function done(emit) {
    emit('done', {});
}

test('real build loop pages a valid tool, returns its full guide, and offers it next round', async () => {
    const requests = [];
    let inspectedName = null;
    const adapter = {
        async stream(_key, _url, _model, messages, options, emit) {
            requests.push({ messages: structuredClone(messages), tools: options.tools });
            assert.ok(messages.some(message => message.role === 'user'
                && message.content === 'Please inspect the available operations before making any change.'));
            if (requests.length === 1) {
                const offered = new Set(options.tools.map(nameOf));
                const missing = TOOL_SCHEMAS.find(item => !offered.has(nameOf(item)));
                assert.ok(missing, 'the 8192-token compact core request should page at least one valid tool');
                inspectedName = nameOf(missing);
                assert.ok(offered.has('app_inspect_catalog'));
                emit('tool_use', call('inspect-1', 'app_inspect_catalog', { components: [`tool:${inspectedName}`] }));
                done(emit);
                return;
            }
            assert.equal(requests.length, 2);
            const offered = options.tools.find(item => nameOf(item) === inspectedName);
            assert.ok(offered, `the inspected tool ${inspectedName} is callable on the next round`);
            assert.deepEqual(withoutDescriptions(offered.function.parameters),
                withoutDescriptions(tool(inspectedName).function.parameters));
            const group = messages.slice(messages.findIndex(message => message.role === 'assistant' && message.tool_calls));
            assert.equal(group[0].role, 'assistant');
            assert.equal(group[0].tool_calls[0].function.name, 'app_inspect_catalog');
            assert.equal(group[1].role, 'tool');
            const help = JSON.parse(group[1].content);
            assert.equal(help.tool, inspectedName);
            assert.equal(help.description, tool(inspectedName).function.description);
            assert.deepEqual(help.parameters, tool(inspectedName).function.parameters);
            emit('text', { text: 'I have the complete instructions for the requested tool.' });
            done(emit);
        },
    };

    const { ctx, events } = makeContext(adapter);
    const turn = {
        toolCallCount: 0, mutatingToolCalls: 0, builtThisTurn: false,
        proposedPlan: null, reviewQuestions: null, heldChange: null,
        persistBroken: false, clientGone: false, lastFinalized: false,
    };
    await runBuildLoop(turn, ctx);

    const windows = events.filter(event => event.name === 'context_window').map(event => event.data);
    assert.equal(windows.length, 2);
    for (const info of windows) {
        assert.equal(info.window, 8192);
        assert.ok(info.estimatedInput <= info.inputLimit);
        assert.ok(info.maxOutput > 0);
        assert.ok(info.offered <= info.available);
    }
    assert.equal(turn.modelEndedTurn, true);
    assert.equal(turn.toolCallCount, 1);
    assert.equal(ctx.messages.at(-1).role, 'tool');
    assert.equal(inspectedName, ctx.openedTool);
});

test('catalog help refuses a real tool outside the active role menu', async () => {
    const allowed = [tool('app_inspect_catalog'), tool('app_get_draft')];
    assert.ok(allowed.every(Boolean));
    assert.ok(tool('app_add_screen'), 'the denied name is a real Studio tool');
    let round = 0;
    const adapter = {
        async stream(_key, _url, _model, _messages, _options, emit) {
            round += 1;
            if (round === 1) emit('tool_use', call('inspect-denied', 'app_inspect_catalog', {
                components: ['tool:app_add_screen'],
            }));
            else emit('text', { text: 'I will stay within the available role.' });
            done(emit);
        },
    };
    const { ctx } = makeContext(adapter, allowed);
    const turn = {
        toolCallCount: 0, mutatingToolCalls: 0, builtThisTurn: false,
        proposedPlan: null, reviewQuestions: null, heldChange: null,
        persistBroken: false, clientGone: false, lastFinalized: false,
    };
    await runBuildLoop(turn, ctx);
    const helpResult = ctx.messages.find(message => message.role === 'tool');
    assert.ok(helpResult);
    assert.match(helpResult.content, /Choose a tool in the current menu/);
    assert.equal(ctx.openedTool, undefined);
    assert.deepEqual(ctx.tools.map(nameOf), ['app_inspect_catalog', 'app_get_draft']);
});
