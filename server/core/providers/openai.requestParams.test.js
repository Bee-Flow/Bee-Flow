/**
 * Contract tests — OpenAI request body construction.
 *
 * Run: node --test core/providers/openai.requestParams.test.js
 *
 * These pin the parameter rules that are a hard 400 when they are wrong:
 * temperature on a model that refuses it, the per-generation prompt-cache TTL
 * parameter, and `strict` on a schema that cannot satisfy structured outputs.
 */

const { test } = require('node:test');
const assert = require('node:assert');

const OpenAIProvider = require('./openai');

const { capture } = require('../../testUtils/openaiCapture.mts');

const MSGS = [{ role: 'user', content: 'hi' }];

test('temperature is withheld from models that refuse it', async () => {
    const provider = new OpenAIProvider();
    const captured = capture(provider);

    await provider.chat('k', null, 'gpt-6-astra', MSGS, { temperature: 0.7 });
    assert.strictEqual(captured.responses.temperature, undefined, 'gpt-6 rejects temperature outright');

    await provider.chat('k', null, 'gpt-5.6-luna', MSGS, { temperature: 0.7 });
    assert.strictEqual(captured.responses.temperature, undefined);

    await provider.chat('k', null, 'gpt-4o', MSGS, { temperature: 0.7, useChatCompletions: true });
    assert.strictEqual(captured.completions.temperature, 0.7, 'gpt-4o still takes it');
});

test('the Responses path caps output with max_output_tokens', async () => {
    const provider = new OpenAIProvider();
    const captured = capture(provider);

    // Reasoning headroom is added on top (see openai.outputBudget.test.js).
    await provider.chat('k', null, 'gpt-5.6-terra', MSGS, { maxTokens: 4096, reasoningEffort: 'none' });
    assert.strictEqual(captured.responses.max_output_tokens, 4096);
    assert.strictEqual(captured.responses.max_completion_tokens, undefined);

    await provider.chat('k', null, 'gpt-4o', MSGS, { maxTokens: 4096, useChatCompletions: true });
    assert.strictEqual(captured.completions.max_completion_tokens, 4096);
});

test('the prompt-cache TTL parameter follows the model generation', async () => {
    const provider = new OpenAIProvider();
    const captured = capture(provider);

    await provider.chat('k', null, 'gpt-5.6-sol', MSGS, { promptCacheKey: 'conv_1' });
    assert.deepStrictEqual(captured.responses.prompt_cache_options, { ttl: '30m' });
    assert.strictEqual(captured.responses.prompt_cache_retention, undefined);
    assert.strictEqual(captured.responses.prompt_cache_key, 'conv_1');

    // Older models get NEITHER: their retention already defaults to 24h, and
    // every extra parameter is another thing an older surface can reject.
    await provider.chat('k', null, 'gpt-5.2', MSGS, {});
    assert.strictEqual(captured.responses.prompt_cache_retention, undefined);
    assert.strictEqual(captured.responses.prompt_cache_options, undefined);

    // Unless a caller asks for one explicitly.
    await provider.chat('k', null, 'gpt-5.2', MSGS, { promptCacheRetention: 'in_memory' });
    assert.strictEqual(captured.responses.prompt_cache_retention, 'in_memory');
});

test('no reasoning param is sent to a model that takes none', async () => {
    // Reachable now that Responses is the default for every model.
    const provider = new OpenAIProvider();
    const captured = capture(provider);

    await provider.chat('k', null, 'gpt-4o', MSGS, { reasoningEffort: 'medium' });
    assert.strictEqual(captured.responses.reasoning, undefined);

    await provider.chat('k', null, 'gpt-6-astra', MSGS, { reasoningEffort: 'max' });
    assert.deepStrictEqual(captured.responses.reasoning, { effort: 'max' });
});

test('strict is set only on schemas that satisfy structured outputs', async () => {
    const provider = new OpenAIProvider();
    const captured = capture(provider);

    await provider.chat('k', null, 'gpt-5.6-terra', MSGS, {
        tools: [
            {
                type: 'function',
                function: {
                    name: 'tight',
                    parameters: {
                        type: 'object',
                        properties: { a: { type: 'string' } },
                        required: ['a'],
                        additionalProperties: false,
                    },
                },
            },
            {
                type: 'function',
                function: {
                    name: 'loose',
                    parameters: {
                        type: 'object',
                        properties: { a: { type: 'string' }, b: { type: 'string' } },
                        required: ['a'],
                    },
                },
            },
        ],
    });

    const [tight, loose] = captured.responses.tools;
    assert.strictEqual(tight.name, 'tight');
    assert.strictEqual(tight.strict, true);
    assert.strictEqual(loose.strict, false, 'a schema that cannot be strict says so, rather than staying silent');
    // Responses tools are flat — no `function:{}` wrapper.
    assert.strictEqual(tight.function, undefined);
    assert.ok(tight.parameters);
});

test('native structured output goes to text.format on Responses', async () => {
    const provider = new OpenAIProvider();
    const captured = capture(provider);
    const schema = {
        type: 'object',
        properties: { answer: { type: 'string' } },
        required: ['answer'],
        additionalProperties: false,
    };

    await provider.chat('k', null, 'gpt-5.6-terra', MSGS, {
        responseFormat: { type: 'json_schema', json_schema: { name: 'reply', schema } },
    });
    assert.deepStrictEqual(captured.responses.text.format, {
        type: 'json_schema', name: 'reply', schema, strict: true,
    });

    await provider.chat('k', null, 'gpt-4o', MSGS, {
        useChatCompletions: true,
        responseFormat: { type: 'json_schema', json_schema: { name: 'reply', schema } },
    });
    assert.strictEqual(captured.completions.response_format.type, 'json_schema');
    assert.strictEqual(captured.completions.response_format.json_schema.name, 'reply');
});

test('extraBody reaches the request, as it does on every other adapter', async () => {
    const provider = new OpenAIProvider();
    const captured = capture(provider);

    await provider.chat('k', null, 'gpt-4o', MSGS, {
        useChatCompletions: true,
        extraBody: { response_format: { type: 'json_object' } },
    });
    assert.deepStrictEqual(captured.completions.response_format, { type: 'json_object' });
});

test('a custom baseUrl is honoured (EU regional processing, proxies)', async () => {
    const provider = new OpenAIProvider();
    let seen = null;
    const OpenAI = require('openai');
    // Exercise the real client constructor rather than the capture stub.
    const client = provider.createClient('k', { baseUrl: 'https://eu.api.openai.com/v1' });
    assert.ok(client instanceof OpenAI);
    seen = client.baseURL;
    assert.strictEqual(seen, 'https://eu.api.openai.com/v1');

    const dflt = provider.createClient('k', {});
    assert.strictEqual(dflt.baseURL, 'https://api.openai.com/v1');
});

test('Azure inherits everything except prompt_cache_options', async () => {
    // '30m' is already the default (12h is an opt-in at 2.5x), and Azure's PTU-M
    // deployments reject the field — sending it buys nothing and risks a 400.
    // (Azure's own cache rules are pinned in azure.test.js.)
    const AzureProvider = require('./azure');
    const azure = new AzureProvider();
    const captured = capture(azure);

    await azure.chat('k', 'https://x.openai.azure.com', 'gpt-5.6-terra', MSGS, { promptCacheKey: 'conv_1' });
    assert.strictEqual(captured.responses.prompt_cache_key, 'conv_1', 'the cache-routing hint still goes');
    assert.strictEqual(captured.responses.prompt_cache_options, undefined);
    assert.strictEqual(captured.responses.prompt_cache_retention, undefined);
    // And Azure keeps its stateless contract.
    assert.strictEqual(captured.responses.store, false);
});

test('a forced tool reaches each API in that API\'s own shape', async () => {
    // Callers build the Chat Completions shape (llmClient.forcedToolChoice).
    // Responses needs it flat, or it answers
    // `400 Missing required parameter: 'tool_choice.name'` — which is what
    // killed a Studio Playbook phase.
    const provider = new OpenAIProvider();
    const captured = capture(provider);
    const tools = [{ type: 'function', function: { name: 'emit', parameters: { type: 'object', properties: {} } } }];
    const forced = { type: 'function', function: { name: 'emit' } };

    await provider.chat('k', null, 'gpt-6-astra', MSGS, { tools, toolChoice: forced });
    assert.deepStrictEqual(captured.responses.tool_choice, { type: 'function', name: 'emit' });

    await provider.chat('k', null, 'gpt-4o', MSGS, { tools, toolChoice: forced, useChatCompletions: true });
    assert.deepStrictEqual(captured.completions.tool_choice, { type: 'function', function: { name: 'emit' } });
});

test('strict is stated explicitly, never left to the default', async () => {
    const provider = new OpenAIProvider();
    const captured = capture(provider);

    await provider.chat('k', null, 'gpt-6-astra', MSGS, {
        tools: [{ type: 'function', function: { name: 'loose', parameters: { type: 'object', properties: { a: { type: 'string' } } } } }],
    });
    // Responses attempts strict mode by default; a schema that cannot satisfy
    // it must say so rather than stay silent.
    assert.strictEqual(captured.responses.tools[0].strict, false);
});

test('OpenAI keeps no copy of the conversation by default: store is false and nothing chains', async () => {
    delete process.env.OPENAI_RESPONSES_STORE;
    const provider = new OpenAIProvider();
    const captured = capture(provider);

    const res = await provider.chat('k', null, 'gpt-6-astra', MSGS, { previousResponseId: 'resp_prev' });
    assert.strictEqual(captured.responses.store, false, 'no 30-day application state at OpenAI');
    assert.strictEqual(captured.responses.previous_response_id, undefined, 'full history instead of chaining');
    assert.strictEqual(res.responseId, null, 'no id to chain from');
});

test('OPENAI_RESPONSES_STORE=1 opts back in to server-side storage and chaining', async () => {
    process.env.OPENAI_RESPONSES_STORE = '1';
    try {
        const provider = new OpenAIProvider();
        const captured = capture(provider);
        await provider.chat('k', null, 'gpt-6-astra', MSGS, { previousResponseId: 'resp_prev' });
        assert.strictEqual(captured.responses.store, true);
        assert.strictEqual(captured.responses.previous_response_id, 'resp_prev');

        // One private, page-aware turn opts out without changing the adapter.
        const privateReply = await provider.chat('k', null, 'gpt-6-astra', MSGS, { previousResponseId: 'resp_prev', store: false });
        assert.strictEqual(captured.responses.store, false);
        assert.strictEqual(captured.responses.previous_response_id, undefined);
        assert.strictEqual(privateReply.responseId, null);
        assert.strictEqual(provider.responsesStore, true);

        const AzureProvider = require('./azure');
        assert.strictEqual(new AzureProvider().responsesStore, false, 'Azure stays stateless whatever the switch says');
    } finally {
        delete process.env.OPENAI_RESPONSES_STORE;
    }
});

test('the user goes as a keyed hash in safety_identifier, never as the raw id in `user`', async () => {
    const saved = process.env.SESSION_SECRET;
    process.env.SESSION_SECRET = 'test-session-secret-0123456789abcdef0123';
    try {
        const provider = new OpenAIProvider();
        const captured = capture(provider);
        await provider.chat('k', null, 'gpt-6-astra', MSGS, { userId: 'user-42' });
        const first = captured.responses.safety_identifier;
        assert.strictEqual(captured.responses.user, undefined, '`user` is deprecated and carried the raw id');
        assert.match(first, /^[0-9a-f]{64}$/, 'an opaque hex digest within the 128-character limit');
        assert.ok(!first.includes('user-42'));

        await provider.chat('k', null, 'gpt-4o', MSGS, { userId: 'user-42', useChatCompletions: true });
        assert.strictEqual(captured.completions.safety_identifier, first, 'stable per user, on both APIs');
        assert.strictEqual(captured.completions.user, undefined);

        await provider.chat('k', null, 'gpt-6-astra', MSGS, { userId: 'user-43' });
        assert.notStrictEqual(captured.responses.safety_identifier, first, 'another user, another identifier');

        // No secret to key it with: nothing is sent rather than something guessable.
        delete process.env.SESSION_SECRET;
        await provider.chat('k', null, 'gpt-6-astra', MSGS, { userId: 'user-42' });
        assert.strictEqual(captured.responses.safety_identifier, undefined);
        assert.strictEqual(captured.responses.user, undefined);

        // Azure: neither field (older deployments do not know safety_identifier).
        process.env.SESSION_SECRET = 'test-session-secret-0123456789abcdef0123';
        const AzureProvider = require('./azure');
        const azure = new AzureProvider();
        azure._loadDeployments = async () => [];
        const az = capture(azure);
        await azure.chat('k', 'https://x.openai.azure.com', 'gpt-5.6-terra', MSGS, { userId: 'user-42' });
        assert.strictEqual(az.responses.safety_identifier, undefined);
        assert.strictEqual(az.responses.user, undefined);
    } finally {
        if (saved === undefined) delete process.env.SESSION_SECRET; else process.env.SESSION_SECRET = saved;
    }
});

test('GPT-6.3 Astra uses Responses for tools and only accepts fixed efforts from low to max', async () => {
    const provider = new OpenAIProvider();
    const captured = capture(provider);
    const model = 'gpt-6.3-astra';
    const caps = require('./openaiModels').describeOpenAIModel(model);
    assert.ok(caps.known && caps.vision && caps.tools);
    assert.deepStrictEqual([caps.context, caps.maxInput, caps.maxOutput], [1050000, 922000, 128000]);
    assert.deepStrictEqual(caps.efforts, ['low', 'medium', 'high', 'xhigh', 'max']);
    const tools = [{ type: 'function', function: { name: 'lookup', parameters: { type: 'object', properties: {} } } }];
    await provider.chat('k', null, model, MSGS, {
        useChatCompletions: true, tools, reasoningEffort: 'none', temperature: 0.4, verbosity: 'low',
    });
    const body = captured.responses;
    assert.strictEqual(body.model, model);
    assert.strictEqual(body.tools[0].name, 'lookup');
    assert.strictEqual(body.reasoning.effort, 'low');
    assert.strictEqual(body.temperature, undefined);
    assert.strictEqual(body.text?.verbosity, undefined);
    assert.deepStrictEqual(body.prompt_cache_options, { ttl: '30m' });
});

test('Astra 6.3 accepts user audio in full and chained Responses input without leaking extra fields', async () => {
    const provider = new OpenAIProvider();
    const captured = capture(provider);
    const file = { type: 'input_audio', file_id: 'file-abc' };
    const inline = { type: 'input_audio', audio_url: 'data:audio/mpeg;base64,YQ==' };
    const text = { type: 'input_text', text: 'Compare' };
    const messages = [{ role: 'user', content: [
        text, { ...file, extra: true }, inline, { type: 'input_audio', audio_url: 'https://example.org/a.mp3' },
    ] }];
    for (const store of [false, true]) {
        provider.responsesStore = store;
        await provider.chat('k', null, 'gpt-6.3-astra', messages, { useChatCompletions: true, previousResponseId: 'resp_prev', reasoningEffort: 'max' });
        assert.deepStrictEqual(captured.responses.input[0].content, [text, file, inline]);
        assert.strictEqual(captured.responses.reasoning.effort, 'max');
    }
    await provider.chat('k', null, 'gpt-6.2-astra', messages);
    assert.deepStrictEqual(captured.responses.input[0].content, [text]);
});
