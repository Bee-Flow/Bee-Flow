// @typecheck strict
/**
 * The generate config the Google adapter builds per model: thinking settings
 * from the Gemini catalogue (./geminiModels.mts), output headroom for thought
 * tokens, forced tool choice by name and native structured output.
 *
 * Run: node --test core/providers/google.config.test.js
 */
const { test } = require('node:test');
const assert = require('node:assert');

const GoogleProvider = require('./google');

const p = new GoogleProvider();
/** @type {(model: string, options: Record<string, any>) => Record<string, any>} */
const cfg = (model, options) => p._buildGenerateConfig(model, options);

test('Gemini 4 gets a thinking level, and xhigh only where the model lists it', () => {
    assert.strictEqual(cfg('gemini-4-neon', { reasoningEffort: 'xhigh' }).thinkingConfig.thinkingLevel, 'xhigh');
    assert.strictEqual(cfg('gemini-4-carbon', { reasoningEffort: 'xhigh' }).thinkingConfig.thinkingLevel, 'high');
    assert.strictEqual(cfg('gemini-4-hydrogen', { reasoningEffort: 'medium' }).thinkingConfig.includeThoughts, true);
});

test('minimal is never sent to a model that does not take it', () => {
    assert.strictEqual(cfg('gemini-3.8-flash', { reasoningEffort: 'minimal' }).thinkingConfig.thinkingLevel, 'low');
    assert.strictEqual(cfg('gemini-3.1-pro-preview', { budgetTokens: 0 }).thinkingConfig.thinkingLevel, 'low');
    assert.strictEqual(cfg('gemini-4-argon', { reasoningEffort: 'minimal' }).thinkingConfig.thinkingLevel, 'low');
    assert.strictEqual(cfg('gemini-3.6-flash', { reasoningEffort: 'minimal' }).thinkingConfig.thinkingLevel, 'minimal');
});

test("effort 'none' asks for the lowest level instead of the model's default", () => {
    const c = cfg('gemini-3-flash-preview', { reasoningEffort: 'none' });
    assert.deepStrictEqual(c.thinkingConfig, { includeThoughts: false, thinkingLevel: 'minimal' });
});

test('Gemini 2.5 budgets are clamped into the model range', () => {
    assert.strictEqual(cfg('gemini-2.5-flash-lite', { reasoningEffort: 'minimal' }).thinkingConfig.thinkingBudget, 512);
    assert.strictEqual(cfg('gemini-2.5-pro', { budgetTokens: 0 }).thinkingConfig.thinkingBudget, 128, '2.5 Pro cannot switch thinking off');
    assert.strictEqual(cfg('gemini-2.5-flash', { budgetTokens: 0 }).thinkingConfig.thinkingBudget, 0);
});

test('the output limit gets room for thought tokens on top of the answer budget', () => {
    // fast tier: 4096 answer tokens with a 4096-token thinking budget used to leave nothing for the answer
    const c25 = cfg('gemini-2.5-flash', { maxTokens: 4096, reasoningEffort: 'medium' });
    assert.strictEqual(c25.thinkingConfig.thinkingBudget, 4096);
    assert.strictEqual(c25.maxOutputTokens, 8192);

    const c3 = cfg('gemini-3-flash-preview', { maxTokens: 4096, reasoningEffort: 'low' });
    assert.ok(c3.maxOutputTokens > 4096, 'headroom for the level');

    const capped = cfg('gemini-3.1-pro-preview', { maxTokens: 60000, reasoningEffort: 'high' });
    assert.strictEqual(capped.maxOutputTokens, 65536, 'never above the model ceiling');

    const noThinking = cfg('gemini-2.5-flash', { maxTokens: 4096, budgetTokens: 0 });
    assert.strictEqual(noThinking.maxOutputTokens, 4096, 'no thinking, no headroom');

    const old = cfg('gemini-2.0-flash', { maxTokens: 4096, reasoningEffort: 'high' });
    assert.strictEqual(old.maxOutputTokens, 4096);
    assert.strictEqual(old.thinkingConfig, undefined);
});

test('a model that thinks by default gets headroom even without an effort', () => {
    const c = cfg('gemini-3-flash-preview', { maxTokens: 2000 });
    assert.strictEqual(c.thinkingConfig, undefined, "the model's own default level");
    assert.ok(c.maxOutputTokens > 2000);
});

test('a forced tool choice by name becomes ANY with allowedFunctionNames', () => {
    const tools = [
        { type: 'function', function: { name: 'a', parameters: { type: 'object' } } },
        { type: 'function', function: { name: 'b', parameters: { type: 'object' } } },
    ];
    const c = cfg('gemini-3-flash-preview', { tools, toolChoice: { type: 'function', function: { name: 'b' } } });
    assert.deepStrictEqual(c.toolConfig, { functionCallingConfig: { mode: 'ANY', allowedFunctionNames: ['b'] } });
});

test('a json_schema response format becomes native structured output', () => {
    const schema = { type: 'object', properties: { v: { type: 'string' } }, required: ['v'], additionalProperties: false };
    const c = cfg('gemini-3-flash-preview', { responseFormat: { type: 'json_schema', json_schema: { name: 'x', schema } } });
    assert.strictEqual(c.responseMimeType, 'application/json');
    assert.deepStrictEqual(c.responseJsonSchema, schema);
    assert.strictEqual(p.supportsStructuredOutput('gemini-3-flash-preview', schema), true);
    assert.strictEqual(p.supportsStructuredOutput('gemini-2.0-flash', schema), false);
});

test('model helpers answer from the catalogue', () => {
    assert.strictEqual(p.supportsReasoning('gemini-4-neon'), true);
    assert.strictEqual(p.supportsReasoning('gemini-2.0-flash'), false);
    assert.strictEqual(p.isImageModel('gemini-3.1-flash-image'), true);
    assert.strictEqual(p.isImageModel('gemini-3-pro-image'), true);
    assert.strictEqual(p.isImageModel('gemini-3.1-flash-image-preview'), true);
    assert.strictEqual(p.isImageModel('gemini-3-flash-preview'), false);
});

/** @param {any} chunksOrError */
function streamStub(chunksOrError) {
    /** @type {Record<string, any>} */
    const seen = {};
    const sp = new GoogleProvider();
    sp.createClient = () => /** @type {any} */ ({
        models: {
            generateContentStream: async (/** @type {any} */ params) => {
                seen.params = params;
                if (chunksOrError instanceof Error) throw chunksOrError;
                return (async function* gen() { for (const c of chunksOrError) yield c; })();
            },
        },
    });
    return { sp, seen };
}

test('stream() hands the caller abort signal to the SDK', async () => {
    const { sp, seen } = streamStub([{ candidates: [{ content: { parts: [{ text: 'hi' }] } }] }]);
    const ac = new AbortController();
    await sp.stream('k', null, 'gemini-3-flash-preview', [{ role: 'user', content: 'q' }], { signal: ac.signal }, () => {});
    assert.ok(seen.params.config.abortSignal, 'an abort signal reaches the SDK');
    ac.abort();
    assert.strictEqual(seen.params.config.abortSignal.aborted, true);
});

test('a stream stopped by the caller ends cleanly, without an error event', async () => {
    const ac = new AbortController();
    ac.abort();
    const err = Object.assign(new Error('This operation was aborted'), { name: 'AbortError' });
    const { sp } = streamStub(err);
    /** @type {string[]} */
    const events = [];
    await sp.stream('k', null, 'gemini-3-flash-preview', [{ role: 'user', content: 'q' }], { signal: ac.signal }, (/** @type {string} */ type) => events.push(type));
    assert.deepStrictEqual(events, ['done']);
});
