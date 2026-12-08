/**
 * Unit tests: the per-runtime knobs of the self-hosted adapter beyond
 * llama.cpp — what Ollama, vLLM and SGLang are told, and what they report.
 *
 * Run: node --test core/providers/local.runtimeKnobs.test.js
 */

const test = require('node:test');
const assert = require('node:assert');

const LocalProvider = require('./local');
const { localContextWindowFor, _resetLocalModelRegistry } = require('./localModels');

// ─── Context windows: Ollama and vLLM ────────────────────────────────────────

test("Ollama: the context window comes from /api/ps once the model is loaded", async () => {
    _resetLocalModelRegistry();
    const box = new LocalProvider('ollama');
    const urls = [];
    let loaded = false;
    box._getJson = async (url) => {
        urls.push(url);
        // /api/ps lists only the models in memory.
        return { models: loaded ? [{ name: 'qwen3:8b', model: 'qwen3:8b', context_length: 4096 }] : [] };
    };
    await box._learnContextWindow('', 'http://ollama.test:11434/v1', 'qwen3:8b', 'ollama');
    assert.strictEqual(localContextWindowFor('qwen3:8b'), null, 'not loaded yet: nothing to learn');
    loaded = true;
    await box._learnContextWindow('', 'http://ollama.test:11434/v1', 'qwen3:8b', 'ollama');
    assert.strictEqual(localContextWindowFor('qwen3:8b'), 4096, 'learned on the next turn, after the model was loaded');
    await box._learnContextWindow('', 'http://ollama.test:11434/v1', 'qwen3:8b', 'ollama');
    assert.deepStrictEqual(urls, Array(2).fill('http://ollama.test:11434/api/ps'), 'asked against the root, and not again once learned');

    // The policy folds at the real limit instead of the 128k default.
    const { contextWindowFor } = require('../llm/contextPolicy');
    assert.strictEqual(contextWindowFor('qwen3:8b'), 4096);
    _resetLocalModelRegistry();
});

test("Ollama: a tag without ':latest' matches the loaded ':latest' entry", async () => {
    _resetLocalModelRegistry();
    const box = new LocalProvider('ollama');
    box._getJson = async () => ({ models: [{ name: 'gemma4:latest', model: 'gemma4:latest', context_length: 32768 }] });
    await box._learnContextWindow('', 'http://ollama2.test:11434', 'gemma4', 'ollama');
    assert.strictEqual(localContextWindowFor('gemma4'), 32768);
    _resetLocalModelRegistry();
});

test('Ollama: an unreachable /api/ps stops being asked after a few misses', async () => {
    _resetLocalModelRegistry();
    const box = new LocalProvider('ollama');
    let calls = 0;
    box._getJson = async () => { calls++; throw new Error('ECONNREFUSED'); };
    for (let i = 0; i < 10; i++) await box._learnContextWindow('', 'http://down-ollama.test:11434', 'qwen3:4b', 'ollama');
    assert.ok(calls >= 1 && calls <= 3, `bounded probing, got ${calls}`);
    _resetLocalModelRegistry();
});

test("Ollama discovery records the windows /api/ps reports for loaded models", async (t) => {
    _resetLocalModelRegistry();
    t.mock.method(globalThis, 'fetch', async (url) => {
        const u = String(url);
        if (u.endsWith('/api/tags')) return Response.json({ models: [{ model: 'qwen3:8b' }] });
        if (u.endsWith('/api/show')) return Response.json({ capabilities: ['completion', 'tools', 'thinking'] });
        if (u.endsWith('/api/ps')) return Response.json({ models: [{ name: 'qwen3:8b', model: 'qwen3:8b', context_length: 8192 }] });
        return new Response('nope', { status: 404 });
    });
    const models = await new LocalProvider('ollama').listModels('', 'http://ollama3.test:11434');
    assert.deepStrictEqual(models.map(m => m.id), ['qwen3:8b']);
    assert.strictEqual(localContextWindowFor('qwen3:8b'), 8192);
    _resetLocalModelRegistry();
});

test("vLLM discovery records max_model_len from /v1/models", async () => {
    _resetLocalModelRegistry();
    const box = new LocalProvider('vllm');
    box._getJson = async () => ({ data: [
        { id: 'Qwen/Qwen3-8B', object: 'model', max_model_len: 32768 },
        { id: 'llama-box', meta: { n_ctx: 16384 }, max_model_len: 65536 },
    ] });
    await box.listModels('', 'http://vllm.test:8000/v1');
    assert.strictEqual(localContextWindowFor('Qwen/Qwen3-8B'), 32768);
    assert.strictEqual(localContextWindowFor('llama-box'), 16384, "llama-server's per-slot n_ctx stays the first answer");
    _resetLocalModelRegistry();
});

// ─── Ollama keep_alive ───────────────────────────────────────────────────────

test('Ollama: keep_alive defaults to 30 minutes and follows OLLAMA_KEEP_ALIVE_DEFAULT', (t) => {
    const ollama = new LocalProvider('ollama');
    const keep = () => ollama.buildRequestBody('qwen3:8b', [], {}).keep_alive;
    const saved = process.env.OLLAMA_KEEP_ALIVE_DEFAULT;
    t.after(() => {
        if (saved === undefined) delete process.env.OLLAMA_KEEP_ALIVE_DEFAULT;
        else process.env.OLLAMA_KEEP_ALIVE_DEFAULT = saved;
    });
    delete process.env.OLLAMA_KEEP_ALIVE_DEFAULT;
    assert.strictEqual(keep(), '30m');
    process.env.OLLAMA_KEEP_ALIVE_DEFAULT = '2h';
    assert.strictEqual(keep(), '2h');
    process.env.OLLAMA_KEEP_ALIVE_DEFAULT = '-1';
    assert.strictEqual(keep(), -1, 'a bare number is seconds, sent as a number (Ollama parses strings as durations)');
    process.env.OLLAMA_KEEP_ALIVE_DEFAULT = '';
    assert.strictEqual(keep(), undefined, "empty: the server's own default applies");
    process.env.OLLAMA_KEEP_ALIVE_DEFAULT = '2h';
    assert.strictEqual(ollama.buildRequestBody('qwen3:8b', [], { keepAlive: '5m' }).keep_alive, '5m', 'a caller value wins');
    assert.strictEqual(new LocalProvider('vllm').buildRequestBody('Qwen/Qwen3-8B', [], {}).keep_alive, undefined, 'Ollama only');
    assert.strictEqual(new LocalProvider('llamacpp').buildRequestBody('qwen3-8b', [], {}).keep_alive, undefined, 'Ollama only');
});

// ─── vLLM / SGLang thinking control ──────────────────────────────────────────

test('vLLM and SGLang get both template switches: enable_thinking and thinking', () => {
    for (const flavor of ['vllm', 'sglang']) {
        const p = new LocalProvider(flavor);
        assert.deepStrictEqual(
            p.buildRequestBody('deepseek-ai/DeepSeek-V3.1', [], { reasoningEffort: 'high' }).chat_template_kwargs,
            { enable_thinking: true, thinking: true }, flavor,
        );
        assert.deepStrictEqual(
            p.buildRequestBody('deepseek-ai/DeepSeek-V3.1', [], { reasoningEffort: 'none' }).chat_template_kwargs,
            { enable_thinking: false, thinking: false }, flavor,
        );
    }
    // An unknown server keeps the one documented convention.
    assert.deepStrictEqual(
        new LocalProvider('openai-compatible').buildRequestBody('Qwen/Qwen3-8B', [], { reasoningEffort: 'high' }).chat_template_kwargs,
        { enable_thinking: true },
    );
});

test('vLLM gets the graded effort and the per-request thinking budget', () => {
    const vllm = new LocalProvider('vllm');
    const low = vllm.buildRequestBody('openai/gpt-oss-120b', [], { reasoningEffort: 'low' });
    assert.strictEqual(low.reasoning_effort, 'low', 'gpt-oss on vLLM grades only reasoning_effort');
    assert.strictEqual(vllm.buildRequestBody('openai/gpt-oss-120b', [], { reasoningEffort: 'xhigh' }).reasoning_effort, 'high', 'clamped to what every vLLM accepts');
    const off = vllm.buildRequestBody('Qwen/Qwen3-8B', [], { reasoningEffort: 'none' });
    assert.strictEqual(off.reasoning_effort, undefined, "off is said by enable_thinking (older vLLM builds reject 'none')");
    assert.strictEqual(off.thinking_token_budget, undefined);
    const budget = vllm.buildRequestBody('Qwen/Qwen3-8B', [], { reasoningEffort: 'high', budgetTokens: 2048.7 });
    assert.strictEqual(budget.thinking_token_budget, 2048);
    assert.strictEqual(vllm.buildRequestBody('Qwen/Qwen3-8B', [], { reasoningEffort: 'none', budgetTokens: 2048 }).thinking_token_budget, undefined, 'no budget next to thinking off');
    assert.strictEqual(new LocalProvider('sglang').buildRequestBody('Qwen/Qwen3-8B', [], { reasoningEffort: 'low', budgetTokens: 512 }).thinking_token_budget, undefined, 'vLLM only');
    assert.strictEqual(new LocalProvider('sglang').buildRequestBody('Qwen/Qwen3-8B', [], { reasoningEffort: 'low' }).reasoning_effort, undefined, 'vLLM only');
});

// ─── Forced tool calls on Ollama ─────────────────────────────────────────────

const TOOL = {
    type: 'function',
    function: {
        name: 'classify',
        description: 'Pick the topic of the message.',
        parameters: { type: 'object', properties: { topic: { type: 'string' } }, required: ['topic'] },
    },
};

test('Ollama: a forced tool is answered as schema-constrained JSON, with no tool on the list', () => {
    const body = new LocalProvider('ollama').buildRequestBody('qwen3:8b', [
        { role: 'system', content: 'stable' },
        { role: 'user', content: 'Is this about billing?' },
    ], { tools: [TOOL], toolChoice: { type: 'function', function: { name: 'classify' } }, forcedTool: TOOL });
    assert.deepStrictEqual(body.response_format, { type: 'json_schema', json_schema: { name: 'classify', schema: TOOL.function.parameters } });
    assert.strictEqual(body.tools, undefined, 'Ollama has no tool_choice: a listed tool could still win over the format');
    assert.strictEqual(body.tool_choice, undefined);
    const messages = body.messages;
    assert.strictEqual(messages.length, 2);
    assert.strictEqual(messages[0].content, 'stable', 'the cached system prompt is untouched');
    assert.match(messages[1].content, /^Is this about billing\?\n\n/);
    assert.match(messages[1].content, /classify/);
    assert.match(messages[1].content, /Pick the topic of the message\./);
    assert.match(messages[1].content, /"topic"/, 'the schema is in the prompt: the grammar alone does not tell the model what the fields mean');
});

test('Ollama: a forced tool after a tool result gets its instruction as a new user turn', () => {
    const body = new LocalProvider('ollama').buildRequestBody('qwen3:8b', [
        { role: 'user', content: 'go' },
        { role: 'assistant', content: '', tool_calls: [{ id: 'c1', type: 'function', function: { name: 'x', arguments: '{}' } }] },
        { role: 'tool', tool_call_id: 'c1', content: 'result' },
    ], { tools: [TOOL], forcedTool: TOOL });
    const last = body.messages[body.messages.length - 1];
    assert.strictEqual(last.role, 'user');
    assert.match(last.content, /classify/);
});

test('Ollama: without a forced tool the tool list is untouched', () => {
    const body = new LocalProvider('ollama').buildRequestBody('qwen3:8b', [{ role: 'user', content: 'hi' }], { tools: [TOOL] });
    assert.strictEqual(body.tools.length, 1);
    assert.strictEqual(body.response_format, undefined);
});

// ─── Per-organisation cache salt on vLLM ─────────────────────────────────────

test('vLLM: requests carry a per-organisation cache_salt that reveals nothing', (t) => {
    const saved = process.env.LOCAL_VLLM_CACHE_SALT;
    t.after(() => {
        if (saved === undefined) delete process.env.LOCAL_VLLM_CACHE_SALT;
        else process.env.LOCAL_VLLM_CACHE_SALT = saved;
    });
    delete process.env.LOCAL_VLLM_CACHE_SALT;
    const vllm = new LocalProvider('vllm');
    const a1 = vllm.buildRequestBody('Qwen/Qwen3-8B', [], { orgId: 'org-a' }).cache_salt;
    const a2 = vllm.buildRequestBody('Qwen/Qwen3-8B', [], { orgId: 'org-a' }).cache_salt;
    const b = vllm.buildRequestBody('Qwen/Qwen3-8B', [], { orgId: 'org-b' }).cache_salt;
    assert.strictEqual(typeof a1, 'string');
    assert.strictEqual(a1, a2, 'one organisation shares its own cache');
    assert.notStrictEqual(a1, b, 'two organisations never share one');
    assert.ok(!String(a1).includes('org-a'), 'a keyed hash, not the id');
    assert.strictEqual(vllm.buildRequestBody('Qwen/Qwen3-8B', [], {}).cache_salt, undefined, 'no organisation: nothing to salt');
    assert.strictEqual(new LocalProvider('llamacpp').buildRequestBody('qwen3-8b', [], { orgId: 'org-a' }).cache_salt, undefined, 'vLLM only');
    assert.strictEqual(new LocalProvider('ollama').buildRequestBody('qwen3:8b', [], { orgId: 'org-a' }).cache_salt, undefined, 'vLLM only');
    process.env.LOCAL_VLLM_CACHE_SALT = '0';
    assert.strictEqual(vllm.buildRequestBody('Qwen/Qwen3-8B', [], { orgId: 'org-a' }).cache_salt, undefined, 'switched off for a vLLM build that refuses the field');
});
