// @typecheck strict
/**
 * Preserved thinking: a replayed thinking block is bound to the conversation
 * that produced it. Our runtime does not keep each turn's volatile block, so
 * the history the model saw is not byte-for-byte what we replay, and the API
 * answers 400 on Fable / Mythos 5.2 (and may on Opus / Sonnet / Haiku 5.5).
 * The adapter asks the API to drop such blocks instead
 * (`thinking.block_binding.prefix_mismatch_behavior: 'drop_block'`, beta
 * thinking-binding-controls-2026-08-01), so a turn no longer costs a 400 and
 * a second request. Only with adaptive thinking on, never with Sonnet 5.5's
 * `between_tools`.
 *
 * Run: cd server && node --test core/providers/claude.blockBinding.test.js
 */

const assert = require('node:assert/strict');
const { test } = require('node:test');
const ClaudeProvider = require('./claude');

const BINDING_BETA = 'thinking-binding-controls-2026-08-01';
const HISTORY = [
    { role: 'system', content: 'stable' },
    { role: 'user', content: 'q1' },
    { role: 'assistant', content: 'a1', thinking: [{ text: '', signature: 'sig-1' }] },
    { role: 'system', content: 'Now: 10:41' },
    { role: 'user', content: 'q2' },
];

test('preserved-thinking models replaying thinking ask for drop_block, with the beta header', () => {
    const p = new ClaudeProvider();
    for (const model of ['claude-fable-5-2', 'claude-opus-5-5', 'claude-sonnet-5-5', 'claude-mythos-5-1']) {
        const params = /** @type {any} */ (p._buildSdkParams(model, HISTORY, { reasoningEffort: 'high' }));
        assert.deepEqual(params.thinking.block_binding, { prefix_mismatch_behavior: 'drop_block' }, model);
        const betas = p._requestOptionsFor(params, false)?.headers['anthropic-beta'] || '';
        assert.ok(betas.split(',').includes(BINDING_BETA), `${model}: ${betas}`);
    }
});

test('the beta rides along with the oauth and context-management betas', () => {
    const p = new ClaudeProvider();
    const params = /** @type {any} */ (p._buildSdkParams('claude-opus-5-5', HISTORY, {
        reasoningEffort: 'high', tools: [{ name: 't', input_schema: { type: 'object' } }], toolChoice: 'auto',
    }));
    const betas = p._requestOptionsFor(params, true)?.headers['anthropic-beta'].split(',');
    assert.deepEqual(betas, ['oauth-2025-04-20', 'context-management-2025-06-27', BINDING_BETA]);
});

test('no binding where it does not apply', () => {
    const p = new ClaudeProvider();
    const cases = /** @type {Array<[string, Record<string, unknown>]>} */ ([
        ['claude-sonnet-5', { reasoningEffort: 'high' }],          // no preserved thinking
        ['claude-sonnet-5-5', { reasoningEffort: 'none' }],        // between_tools takes no other field
        ['claude-haiku-5-5', {}],                                  // thinking disabled
        ['claude-fable-5-2', { reasoningEffort: 'high', _noThinkingReplay: true }], // nothing replayed
    ]);
    for (const [model, opts] of cases) {
        const params = /** @type {any} */ (p._buildSdkParams(model, HISTORY, opts));
        assert.equal(params.thinking?.block_binding, undefined, `${model} ${JSON.stringify(opts)}`);
        const betas = p._requestOptionsFor(params, false)?.headers['anthropic-beta'] || '';
        assert.ok(!betas.includes(BINDING_BETA), `${model}: no binding beta`);
    }
});

test('chat(): an API that rejects block_binding gets the request again without it', async () => {
    const p = new ClaudeProvider();
    /** @type {any[]} */
    const sent = [];
    /** @type {any} */ (p).createClient = () => ({
        messages: {
            create: async (/** @type {any} */ params, /** @type {any} */ reqOpts) => {
                sent.push({ params: JSON.parse(JSON.stringify(params)), headers: reqOpts?.headers || null });
                if (params.thinking?.block_binding) {
                    throw Object.assign(new Error('400 thinking.block_binding: Extra inputs are not permitted'),
                        { status: 400, error: { type: 'error', error: { type: 'invalid_request_error', message: 'thinking.block_binding: Extra inputs are not permitted' } } });
                }
                return { content: [{ type: 'text', text: 'ok' }], stop_reason: 'end_turn', usage: { input_tokens: 1, output_tokens: 1 } };
            },
        },
    });
    const res = await p.chat('k', null, 'claude-fable-5-2', HISTORY, { reasoningEffort: 'high' });
    assert.equal(res.content, 'ok');
    assert.equal(sent.length, 2);
    assert.equal(sent[1].params.thinking.block_binding, undefined);
    assert.ok(sent[1].params.messages.some((/** @type {any} */ m) => Array.isArray(m.content) && m.content.some((/** @type {any} */ b) => b.type === 'thinking')),
        'the thinking blocks are still replayed on the retry');
    assert.ok(!String(sent[1].headers?.['anthropic-beta'] || '').includes(BINDING_BETA), 'no binding beta on the retry');
});
