'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { studioCacheHints } = require('./studioCache.mts');
const { requestRound } = require('./buildRound');
const Mistral = require('../../../core/providers/mistral');
const LocalProvider = require('../../../core/providers/local');

function scope(providerType = 'mistral', agentKind = 'assistant') {
    return {
        userId: 'editor-17', agentKind, modelId: 'mistral-large-latest', cfg: { providerType },
        draftWrap: { orgId: 'private-org', appId: 'app-orders', builderSessionId: 'as_customer-supplied:variable', buildRole: 'owner' },
    };
}

test('the Mistral wire hint accepts Studio and team sessions without shipping the session text', () => {
    const client = new Mistral();
    for (const kind of ['assistant', 'brief', 'coordinator', 'build', 'data', 'code', 'tests']) {
        const c = scope('mistral', kind);
        const first = studioCacheHints(c);
        const next = studioCacheHints(structuredClone(c));
        assert.deepEqual(next, first);
        const params = client.buildParams(c.modelId, [], first);
        assert.equal(params.promptCacheKey, first.promptCacheKey);
        assert.match(params.promptCacheKey, /^bs_[a-f0-9]{48}$/);
        assert.ok(!JSON.stringify(params).includes('customer-supplied'));
        assert.equal(first.orgId, undefined);
    }
});

test('app, actor, permission level, organisation, conversation, model, provider and role are separate', () => {
    const c = scope();
    const cases = [
        c, ...['data', 'build', 'code', 'tests', 'coordinator', 'brief'].map(kind => scope('mistral', kind)),
        { ...c, userId: 'other' }, { ...c, modelId: 'other' }, scope('openai'), scope('azure'),
        ...['appId', 'orgId', 'builderSessionId', 'buildRole'].map(key => ({
            ...c, draftWrap: { ...c.draftWrap, [key]: key === 'buildRole' ? 'builder' : 'different' },
        })),
        { ...c, agentKind: undefined, dataView: 'tables' },
    ];
    assert.equal(new Set(cases.map(item => studioCacheHints(item).promptCacheKey)).size, cases.length);
    assert.equal(studioCacheHints(scope('openai')).studioCachePrefix, true);
    assert.equal(studioCacheHints(scope('azure', 'brief')).studioCachePrefix, false);
    assert.equal(studioCacheHints(scope('openai-compatible')).studioCachePrefix, undefined);
});

test('vLLM retains tenant isolation and separates team tasks, other local endpoints get no foreign cache hints', t => {
    const prior = process.env.LOCAL_VLLM_CACHE_SALT;
    t.after(() => {
        if (prior === undefined) delete process.env.LOCAL_VLLM_CACHE_SALT;
        else process.env.LOCAL_VLLM_CACHE_SALT = prior;
    });
    delete process.env.LOCAL_VLLM_CACHE_SALT;
    const body = c => new LocalProvider(c.cfg.providerType).buildRequestBody('Qwen/Qwen3-8B', [], studioCacheHints(c));
    const a = body(scope('vllm'));
    assert.ok(a.cache_salt);
    assert.equal(body(scope('vllm')).cache_salt, a.cache_salt);
    assert.notEqual(body(scope('vllm', 'tests')).cache_salt, a.cache_salt);
    assert.ok(!JSON.stringify(a).includes('private-org'));
    assert.equal(body(scope('llamacpp')).cache_prompt, true);
    for (const kind of ['openai-compatible', 'lmstudio', 'ollama', 'sglang', 'jan', 'koboldcpp', 'localai', 'tgi']) {
        const b = body(scope(kind));
        for (const field of ['orgId', 'cache_salt', 'prompt_cache_key', 'studioCachePrefix', 'studioCacheScope']) {
            assert.equal(b[field], undefined, kind + ' ' + field);
        }
    }
    process.env.LOCAL_VLLM_CACHE_SALT = '0';
    assert.equal(body(scope('vllm')).cache_salt, undefined);
});

test('a first save inside the loop does not move the next call to another cache key', async () => {
    const calls = [];
    const c = {
        ...scope('openai'), modelId: 'gpt-5.6', profile: {}, tools: [], tier: {}, clientAbort: new AbortController(),
        messages: [{ role: 'system', content: 'App Studio' }, { role: 'user', content: 'Prepare an app' }],
        send() {}, sendError: (code, message) => assert.fail([code, message].join(' ')),
        adapter: { stream: async (_key, _url, _id, messages, options, emit) => {
            calls.push({ options, messages: structuredClone(messages) });
            emit('done', { prompt_tokens: 100, completion_tokens: 5 });
        } },
    };
    const ls = { roundMaxTokens: 4500 };
    c.draftWrap.appId = null;
    await requestRound(0, c, ls);
    c.draftWrap.appId = 'new-app-id';
    c.messages.push({ role: 'assistant', content: 'Step 1' }, { role: 'user', content: 'Next' });
    await requestRound(1, c, ls);
    assert.equal(calls.length, 2);
    assert.equal(calls[0].options.promptCacheKey, calls[1].options.promptCacheKey);
    assert.equal(calls[0].options.studioCachePrefix, true);
    assert.deepEqual(calls[1].messages.slice(0, 2), calls[0].messages);
});
