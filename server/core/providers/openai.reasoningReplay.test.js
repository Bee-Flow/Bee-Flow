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
