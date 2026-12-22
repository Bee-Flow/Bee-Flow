const assert = require('node:assert/strict');
const { test } = require('node:test');
const { normalizeUsage, usageTotalsLogFields } = require('../../../core/providers/usageNormalizer');
const { noteModelUsage } = require('./studioUsage.mts');
const { RunBudget } = require('./team/runBudget.mts');
const { streamWithRetry } = require('./modelStream');

function note(totals, vendor, raw) {
    return noteModelUsage(totals, normalizeUsage(vendor, raw), 'test-usage', vendor);
}

test('a single turn diagnostic counts the last request and browser draws without logging content or billing estimates', t => {
    const { makeTurnUsageLogger } = require('./usageAccounting');
    const rows = [], lines = [];
    t.mock.method(require('../../../stores/usageStore'), 'logUsage', async row => rows.push(row));
    t.mock.method(require('../../../telemetry/log'), 'info', line => lines.push(line));
    const draftWrap = { appId: 'example', def: {}, _turnMessage: 'private request' };
    const turn = { steps: [{ arguments: 'private test' }] };
    const usageTotals = {};
    note(usageTotals, 'openai', { prompt_tokens: 1200, completion_tokens: 10 });
    const finish = makeTurnUsageLogger({ userId: 'owner', resolvedTier: 'fast', modelId: 'test',
        usageTotals, turnStartedAt: Date.now(), draftWrap, turn });
    draftWrap._screenshotsThisTurn = 3;
    turn.contextWindow = { estimatedInput: 1974, offered: 40, available: 111, removedRounds: 1, prompt: 'private code' };
    finish('finalized');
    finish('error');
    assert.equal(rows.length, 1);
    assert.equal(rows[0].estimatedInput, undefined);
    assert.equal(lines.length, 1);
    assert.doesNotMatch(lines[0], /private/);
    const record = JSON.parse(lines[0].slice(lines[0].indexOf('{')));
    assert.deepEqual([record.estimatedInput, record.toolsOffered, record.toolsAvailable, record.removedRounds,
        record.previewsUsed, record.outcome], [1974, 40, 111, 1, 3, 'finalized']);
});

test('cache reads include a genuine zero only when reported, with a separate measured denominator', () => {
    const turn = {};
    const unknown = note(turn, 'openai', { prompt_tokens: 6400, completion_tokens: 100 });
    assert.equal(unknown.modelUsage.observedRounds, 0);
    const zero = note(turn, 'google', { promptTokenCount: 1024, cachedContentTokenCount: 0 });
    assert.equal(zero.modelUsage.observedRounds, 1);
    const { modelUsage } = note(turn, 'openai', { input_tokens: 4096, input_tokens_details: { cached_tokens: 2048 }, output_tokens: 550 });
    assert.deepEqual(modelUsage, {
        inputTokens: 11520, outputTokens: 650, cachedTokens: 2048, createdTokens: 0,
        observedRounds: 2, rounds: 3, observedInput: 5120,
    });
    assert.equal(usageTotalsLogFields(turn).cached_tokens, 2048);
    assert.equal(unknown.modelUsage.inputTokens, 6400, 'old events stay snapshots');
    assert.equal(note({}, 'mistral', { prompt_tokens: 8 }).modelUsage.rounds, 1);
});

test('Claude reports uncached input, while the price and billing row retain cache write rates and provider counts', () => {
    const turn = {};
    const raw = { input_tokens: 120, output_tokens: 60, cache_read_input_tokens: 800, cache_creation_input_tokens: 128,
        cache_creation: { ephemeral_5m_input_tokens: 98, ephemeral_1h_input_tokens: 30 } };
    const u = normalizeUsage('claude', raw);
    const model = 'claude-sonnet-4-5';
    const { modelUsage, estimatedCost } = noteModelUsage(turn, u, model, 'claude');
    assert.deepEqual(modelUsage, {
        inputTokens: 1048, outputTokens: 60, cachedTokens: 800, createdTokens: 128,
        observedRounds: 1, rounds: 1, observedInput: 1048,
    });
    const row = usageTotalsLogFields(turn);
    assert.equal(row.prompt_tokens, 120);
    assert.equal(row.cache_creation_1h_tokens, 30);
    assert.equal(estimatedCost, require('../../../core/llm/modelCosts').rateUsage({ ...u, model, provider_type: 'claude' }).cost);
});

test('team totals replace successive snapshots, count cached input against limits, and separate concurrent agents', () => {
    const t = {};
    const limits = { maxTokens: 3500, maxCostCents: 0 };
    const budget = new RunBudget(limits);
    budget.note('role#1', note(t, 'google', { promptTokenCount: 2048, cachedContentTokenCount: 1024 }), 'm', 'role');
    budget.note('other#1', note({}, 'mistral', { prompt_tokens: 290 }), 'm2', 'other');
    assert.equal(budget.over(), null);
    budget.note('role#1', note(t, 'google', { promptTokenCount: 200, cachedContentTokenCount: 0 }), 'm', 'role');
    budget.note('role#2', note({}, 'claude', { input_tokens: 15, cache_read_input_tokens: 1000 }), 'm', 'role');
    assert.equal(budget.used().tokens, 3553);
    assert.equal(budget.over(), 'tokens');
    assert.equal(budget.measurements().observedRounds, 3);
    assert.equal(budget.measurements('role').inputTokens, 3263);
    assert.equal(budget.measurements('other').observedRounds, 0);
    assert.equal(budget.measurements().cachedTokens, 2024);
    const priced = new RunBudget({ ...limits, maxCostCents: 5 }, () => 1);
    priced.note('a', { estimatedCost: 0.041 });
    assert.equal(priced.over(), null);
    priced.note('a', { estimatedCost: 0.056 });
    assert.equal(priced.over(), 'cost');
});

test('Studio keeps signed replay for the next round and only streams the answer to the editor', async () => {
    const emitted = [];
    const adapter = {
        async stream(_key, _url, _model, _messages, _options, send) {
            send('thinking_start', { partId: 'p' });
            send('thinking', { partId: 'p', text: 'private sample' });
            send('thinking_signature', { partId: 'p', signature: 'mock-sig' });
            send('thinking_stop', { partId: 'p' });
            send('text', { text: 'Answer.' });
            send('done', normalizeUsage('google', { promptTokenCount: 3, cachedContentTokenCount: 0 }));
        },
    };
    const result = await streamWithRetry(adapter, {}, 'sample', [], {}, { send: (event, data) => emitted.push([event, data]) });
    assert.equal(result.thinkingParts[0].signature, 'mock-sig');
    assert.equal(result.content, 'Answer.');
    assert.doesNotMatch(JSON.stringify(emitted), /thinking|private sample|mock-sig/);
    assert.equal(noteModelUsage({}, result.usage, 'test', 'google').modelUsage.observedRounds, 1);
});

test('only the visible receipt retains usage through a reload, never the history sent to a model', () => {
    const { assistantEntry } = require('./turnRecord.mts');
    const { keptHistory, sanitizeHistory } = require('./turnLoop');
    const { modelUsage } = note({}, 'mistral', { prompt_tokens: 1200, cached_tokens: 300 });
    const window = { estimatedInput: 1100, inputLimit: 16000, available: 20, offered: 20 };
    const entry = assistantEntry(['Your table is ready.'], { modelUsage, contextWindow: window }, null, {});
    assert.deepEqual(keptHistory([entry])[0].modelUsage, modelUsage);
    assert.deepEqual(keptHistory([entry])[0].contextWindow, window);
    assert.deepEqual(sanitizeHistory([entry]), [{ role: 'assistant', content: 'Your table is ready.' }]);
});

test('provider-shaped counts survive the stream copy, including measured zero and a nested cache hit', () => {
    const { inheritCacheReadReported } = require('../../../core/providers/usageNormalizer');
    const totals = {};
    for (const reused of [0, 1400]) {
        const payload = { prompt_tokens: 2100, completion_tokens: 150, prompt_tokens_details: { cached_tokens: reused } };
        const value = inheritCacheReadReported({ ...payload }, payload);
        const { modelUsage } = noteModelUsage(totals, value, 'scripted', 'mock');
        assert.equal(modelUsage.observedRounds, reused ? 2 : 1);
        assert.equal(modelUsage.cachedTokens, reused);
        assert.equal(modelUsage.observedInput, modelUsage.inputTokens);
    }
});

test('the public usage event only carries counters, with a reported zero distinct from no reading', () => {
    const { publicRoundUsage } = require('./studioUsage.mts');
    const raw = { prompt_tokens: 120, completion_tokens: 42, request_id: 'server only',
        timings: { prompt_n: 25, cache_n: 95, predicted_per_second: 2.4, private: 'do not emit', prompt_ms: -1 },
        thoughtSignature: 'private', data: { cached_tokens: 90 } };
    const expected = { prompt_tokens: 120, completion_tokens: 42, timings: { prompt_n: 25, cache_n: 95, predicted_per_second: 2.4 } };
    assert.deepEqual(publicRoundUsage(raw, 'mock'), expected);
    assert.deepEqual(publicRoundUsage({ ...raw, cached_tokens: 0 }, 'mock'), { ...expected, cached_tokens: 0 });
});
