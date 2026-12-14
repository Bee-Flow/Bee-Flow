/**
 * Encrypted reasoning travels from one tool round to the next.
 *
 * Without server-side storage (Azure always, OpenAI by default) OpenAI returns
 * a reasoning model's reasoning as encrypted items and asks for them back with
 * the function calls they led to. The adapter used to capture them, but no tool
 * loop ever passed them on, so every tool round started its reasoning from
 * scratch. These tests drive the real adapters with a stubbed SDK client.
 *
 * Run: node --require ./testUtils/registerFeatures.js --test core/providers/openai.reasoningReplay.test.js
 */

const { test, after } = require('node:test');
const assert = require('node:assert');

const { useConfigRows } = require('../../testUtils/configRows');

const config = useConfigRows();
after(config.restore);

const OpenAIProvider = require('./openai');
const AzureProvider = require('./azure');
const { attachReasoningReplay, carryReasoningReplay } = require('./reasoningReplay.mts');
const { sanitizeMessages } = require('../../utils/messageUtils');

const REASONING = { type: 'reasoning', id: 'rs_1', summary: [], encrypted_content: 'ENCRYPTED-BLOB' };
const CALL = { type: 'function_call', id: 'fc_1', call_id: 'call_1', name: 'lookup', arguments: '{}' };
const TOOLS = [{ type: 'function', function: { name: 'lookup', description: 'd', parameters: { type: 'object', properties: {} } } }];

/** An SDK client whose responses.create answers from `replies` in turn and records every request. */
function scriptedClient(replies, sent) {
    let i = 0;
    return {
        responses: {
            create: async (params) => {
                sent.push(JSON.parse(JSON.stringify(params)));
                return replies[i++];
            },
        },
    };
}

const roundOne = { id: 'r1', status: 'completed', output: [REASONING, CALL], output_text: '', usage: { input_tokens: 10, output_tokens: 5 } };
const roundTwo = { id: 'r2', status: 'completed', output: [], output_text: 'done', usage: { input_tokens: 20, output_tokens: 5 } };

test('llmClient tool loop: round 2 replays round 1\'s reasoning item right before its function call', async () => {
    const llmClient = require('../llm/llmClient');
    const provider = new OpenAIProvider();
    const sent = [];
    const client = scriptedClient([roundOne, roundTwo], sent);
    provider.createClient = () => client;
    const orig = llmClient._resolve;
    llmClient._resolve = async () => ({ apiKey: 'k', baseUrl: '', adapter: provider, providerType: 'openai', modelId: 'gpt-6-astra', project: null, location: null, serviceAccountKey: null });
    let r;
    try {
        r = await llmClient.runToolLoop('gpt-6-astra', [{ role: 'user', content: 'look it up' }], TOOLS, {}, async () => 'found');
        assert.strictEqual(r.content, 'done');
    } finally {
        llmClient._resolve = orig;
    }
    assert.strictEqual(sent.length, 2);
    const input = sent[1].input;
    const ri = input.findIndex(i => i.type === 'reasoning');
    const fc = input.findIndex(i => i.type === 'function_call');
    assert.ok(ri >= 0, 'the reasoning item is replayed');
    assert.deepStrictEqual(input[ri], REASONING, 'exactly as it was received');
    assert.strictEqual(fc, ri + 1, 'immediately followed by the function call it led to');
    // The loop's own history does not grow an enumerable copy: it is turn-scoped.
    assert.ok(!JSON.stringify(r.messages).includes('ENCRYPTED-BLOB'), 'never in what a caller might store');
});

test('the result and the stream name the model that wrote the reasoning; Azure by its mapped model', async () => {
    const openai = new OpenAIProvider();
    const sent = [];
    openai.createClient = () => scriptedClient([roundOne], sent);
    const res = await openai.chat('k', null, 'gpt-6-astra', [{ role: 'user', content: 'x' }], { tools: TOOLS });
    assert.deepStrictEqual(res.reasoningItems, [REASONING]);
    assert.strictEqual(res.reasoningModel, 'gpt-6-astra');

    const azure = new AzureProvider();
    azure._loadDeployments = async () => [];
    azure._modelFor = (d) => (d === 'prod-chat' ? 'gpt-6.1-sol' : d);
    azure.createClient = () => ({
        responses: {
            create: async () => ({
                async *[Symbol.asyncIterator]() {
                    yield { type: 'response.completed', response: { ...roundOne, status: 'completed' } };
                },
            }),
        },
    });
    let done = null;
    await azure.stream('k', 'https://x.openai.azure.com', 'prod-chat', [{ role: 'user', content: 'x' }], { tools: TOOLS }, (type, data) => {
        if (type === 'done') done = data;
    });
    assert.deepStrictEqual(done.reasoningItems, [REASONING]);
    assert.strictEqual(done.reasoningModel, 'gpt-6.1-sol', 'the model, not the deployment name');
});

test('reasoning from another model, or without the tool calls it led to, is not replayed', () => {
    const provider = new OpenAIProvider();
    const withCalls = (model) => attachReasoningReplay({
        role: 'assistant', content: null,
        tool_calls: [{ id: 'call_1', type: 'function', function: { name: 'lookup', arguments: '{}' } }],
    }, { reasoningItems: [REASONING], reasoningModel: model });

    const same = provider.toResponsesInput([withCalls('gpt-6-astra')], { replayModel: 'gpt-6-astra' });
    assert.ok(same.some(i => i.type === 'reasoning'), 'same model: replayed');

    const other = provider.toResponsesInput([withCalls('gpt-6-astra')], { replayModel: 'gpt-6.1-sol' });
    assert.ok(!other.some(i => i.type === 'reasoning'), 'a model swap mid-turn drops it');

    const noCalls = attachReasoningReplay({ role: 'assistant', content: 'text' }, { reasoningItems: [REASONING], reasoningModel: 'gpt-6-astra' });
    const plain = provider.toResponsesInput([noCalls], { replayModel: 'gpt-6-astra' });
    assert.ok(!plain.some(i => i.type === 'reasoning'), 'no function call to follow it: not sent');
});

test('the replay fields are turn-scoped: invisible to JSON, passed on by sanitizeMessages and carry', () => {
    const msg = attachReasoningReplay({ role: 'assistant', content: null, tool_calls: [] }, { reasoningItems: [REASONING], reasoningModel: 'gpt-6-astra' });
    assert.deepStrictEqual(msg.reasoningItems, [REASONING]);
    assert.ok(!JSON.stringify(msg).includes('ENCRYPTED-BLOB'), 'a stored conversation never holds them');
    const [clean] = sanitizeMessages([msg]);
    assert.deepStrictEqual(clean.reasoningItems, [REASONING]);
    assert.strictEqual(clean.reasoningModel, 'gpt-6-astra');
    const copy = carryReasoningReplay(msg, { ...msg });
    assert.deepStrictEqual(copy.reasoningItems, [REASONING]);
    // Nothing to attach: the message is left alone.
    const bare = attachReasoningReplay({ role: 'assistant' }, { reasoningItems: [] });
    assert.ok(!('reasoningItems' in bare));
});

test('agent runtime: the assistant tool-call message carries the round\'s reasoning', () => {
    const { buildRoundAssistantMessage } = require('../agentRuntime/chatStream/toolRoundGate');
    const { assistantMessage } = buildRoundAssistantMessage({
        currentToolCalls: [{ id: 'call_1', function: { name: 'lookup', arguments: '{}' } }],
        contentBuffer: '',
        onEvent: () => {},
        _snapshotThinkingParts: () => [],
        reasoningSource: { reasoningItems: [REASONING], reasoningModel: 'gpt-6-astra', prompt_tokens: 1 },
    });
    assert.deepStrictEqual(assistantMessage.reasoningItems, [REASONING]);
    assert.ok(!JSON.stringify(assistantMessage).includes('ENCRYPTED-BLOB'), 'not persisted with the conversation');
    const input = new OpenAIProvider().toResponsesInput(sanitizeMessages([assistantMessage]), { replayModel: 'gpt-6-astra' });
    assert.ok(input.some(i => i.type === 'reasoning'));
});

test('direct chat: the stream callback hands every done event\'s reasoning to the turn', () => {
    const { makeStreamCallback } = require('../../usecases/ai/directChat/toolExec');
    let source = 'unset';
    const cb = makeStreamCallback({
        send: () => {}, streamContent: () => {}, getThinkingPart: () => ({}), maybeStreamNotebook: () => {},
        streamUntok: { restore: (t) => t }, isMuted: () => false, appendContent: () => {}, appendThinking: () => {},
        getThinkingParts: () => [], pushToolCall: () => {}, setLastResponseId: () => {}, responseIdLog: '',
        setReasoningSource: (s) => { source = s; },
    });
    cb('done', { reasoningItems: [REASONING], reasoningModel: 'gpt-6-astra' });
    assert.deepStrictEqual(source.reasoningItems, [REASONING]);
    cb('done', {});
    assert.deepStrictEqual(source, {}, 'a later stream without reasoning replaces it');
});

test('Astra persistent mode replays the complete ordered response and original call IDs across tool rounds', async () => {
    const llmClient = require('../llm/llmClient');
    const provider = new OpenAIProvider();
    provider.responsesStore = true;
    const output = [
        { type: 'reasoning_deadline', deadline: 1800000000, reason: 'activated' },
        { type: 'clock_call', call_id: 'clock_1' },
        { type: 'clock_call_output', call_id: 'clock_1', output: 'time' },
        { type: 'message', phase: 'commentary', role: 'assistant', content: [] },
        REASONING, CALL,
    ];
    const sent = [];
    const client = scriptedClient([{ ...roundOne, output }, roundTwo], sent);
    provider.createClient = () => client;
    const model = 'gpt-6.3-astra';
    const orig = llmClient._resolve;
    llmClient._resolve = async () => ({ apiKey: 'k', baseUrl: '', adapter: provider, providerType: 'openai', modelId: model });
    try {
        await llmClient.runToolLoop(model, [{ role: 'user', content: 'check' }], TOOLS, {
            useChatCompletions: true, reasoningEffort: 'persistent', previousResponseId: 'resp_old',
        }, async () => 'found');
    } finally {
        llmClient._resolve = orig;
    }
    assert.strictEqual(sent.length, 2);
    for (const body of sent) {
        assert.strictEqual(body.store, false);
        assert.strictEqual(body.previous_response_id, undefined);
        assert.deepStrictEqual(body.include, ['reasoning.encrypted_content']);
        assert.deepStrictEqual(body.reasoning, { experimental: { persistent: { deadline: '24h' } } });
        assert.deepStrictEqual(body.tools.map(t => t.type), ['function', 'clock']);
    }
    assert.deepStrictEqual(sent[1].input.slice(1, -1), output);
    assert.deepStrictEqual(sent[1].input.at(-1), { type: 'function_call_output', call_id: 'call_1', output: 'found' });
});

test('streamed hosted video and clock calls survive without encrypted items and stay out of JSON history', async () => {
    const provider = new OpenAIProvider();
    const model = 'gpt-6.3-astra';
    const ref = { type: 'input_video_reference', execution: 'server', file_id: 'file-abc' };
    const messages = [{ role: 'user', content: [{ ...ref, extra: true }] }];
    const output = [{ type: 'video_read_call', call_id: 'v' }, { type: 'video_read_call_output', call_id: 'v' }, CALL];
    const signal = new AbortController().signal;
    const opts = { reasoningEffort: 'persistent', signal, tools: TOOLS };
    let done;
    provider.createClient = () => ({ responses: { create: async (body, sdk) => {
        assert.strictEqual(sdk.signal, signal);
        assert.strictEqual(sdk.timeout, 86400000);
        assert.strictEqual(body.stream, true);
        assert.deepStrictEqual(body.input[0].content, [ref]);
        assert.deepStrictEqual(body.tools.slice(1), [{ type: 'clock' }, { type: 'video_read', execution: 'server' }]);
        return [{ type: 'response.completed', response: { ...roundOne, output } }];
    } } });
    await provider.stream('k', null, model, messages, opts, (type, data) => { if (type === 'done') done = data; });
    const assistant = attachReasoningReplay({ role: 'assistant', tool_calls: [{ id: 'call_1' }] }, done);
    assert.ok(!JSON.stringify(assistant).includes('reasoningItems'));
    const next = provider._buildResponsesParams(model, sanitizeMessages([...messages, assistant]), opts);
    assert.deepStrictEqual(next.input.slice(1), output);
});

test('video alone uses Responses without changing fixed effort, and unsupported models fail before inference', () => {
    const provider = new OpenAIProvider();
    const messages = [{ role: 'user', content: [{ type: 'input_video_reference', execution: 'server', file_id: 'file-abc' }] }];
    const model = 'gpt-6.3-astra';
    assert.ok(provider.shouldUseResponsesApi(model, { useChatCompletions: true }, messages));
    const body = provider._buildResponsesParams(model, messages, { reasoningEffort: 'low' });
    assert.deepStrictEqual(body.tools, [{ type: 'video_read', execution: 'server' }]);
    assert.deepStrictEqual(body.reasoning, { effort: 'low' });
    assert.throws(() => provider._buildResponsesParams('gpt-6.2-astra', messages), /require OpenAI/);
    assert.throws(() => provider._buildResponsesParams('gpt-6.2-astra', [], { reasoningEffort: 'persistent' }), /require OpenAI/);
    assert.throws(() => provider._buildResponsesParams(model, [], { reasoningEffort: 'persistent', extraBody: { truncation: 'auto' } }), /truncation/);
});
