// @typecheck strict
/**
 * max_tokens with thinking on.
 *
 * Thinking tokens count toward max_tokens, so a tier's 4096 or an admin's
 * 8000 caps the thinking AND the answer together: on deep or agent turns the
 * budget ran out and the user saw "the model hit its output length limit".
 * max_tokens costs nothing by itself (only generated tokens are billed, and
 * the output rate limit counts generated tokens too), so a streamed call with
 * thinking on gets at least CLAUDE_THINKING_MIN_MAX_TOKENS (default 32768).
 * A non-streamed call keeps the 16384 floor (the SDK's non-streaming time-out
 * estimate). Never above the model's own output cap.
 *
 * Run: cd server && node --test core/providers/claude.maxTokens.test.js
 */

const assert = require('node:assert/strict');
const { test } = require('node:test');
const ClaudeProvider = require('./claude');

const MSGS = [{ role: 'user', content: 'hi' }];

test('a streamed call with thinking on gets the thinking floor; a non-streamed one keeps 16384', () => {
    const p = new ClaudeProvider();
    assert.equal(p._buildSdkParams('claude-opus-5-5', MSGS, { reasoningEffort: 'high', maxTokens: 4096, _stream: true }).max_tokens, 32768);
    assert.equal(p._buildSdkParams('claude-opus-5-5', MSGS, { reasoningEffort: 'high', maxTokens: 4096 }).max_tokens, 16384);
    assert.equal(p._buildSdkParams('claude-opus-5-5', MSGS, { reasoningEffort: 'high', maxTokens: 64000, _stream: true }).max_tokens, 64000,
        'a higher value is kept');
});

test('thinking off: the caller value stands', () => {
    const p = new ClaudeProvider();
    assert.equal(p._buildSdkParams('claude-haiku-5-5', MSGS, { maxTokens: 4096, _stream: true }).max_tokens, 4096);
    assert.equal(p._buildSdkParams('claude-sonnet-5', MSGS, { reasoningEffort: 'none', maxTokens: 4096, _stream: true }).max_tokens, 4096);
});

test('never above the model output cap', () => {
    const p = new ClaudeProvider();
    assert.equal(p._buildSdkParams('claude-haiku-4-5', MSGS, { maxTokens: 100_000 }).max_tokens, 64_000);
    assert.equal(p._buildSdkParams('claude-opus-5-5', MSGS, { reasoningEffort: 'high', maxTokens: 500_000, _stream: true }).max_tokens, 128_000);
});

test('stream() asks for the streamed floor', async () => {
    const p = new ClaudeProvider();
    /** @type {any[]} */
    const sent = [];
    /** @type {any} */ (p).createClient = () => ({
        messages: {
            stream: (/** @type {any} */ params) => {
                sent.push(params);
                const events = /** @type {any} */ ((async function* () {})());
                events.finalMessage = async () => ({ content: [], stop_reason: 'end_turn', usage: { input_tokens: 1, output_tokens: 1 } });
                return events;
            },
        },
    });
    await p.stream('k', null, 'claude-opus-5-5', MSGS, { reasoningEffort: 'high', maxTokens: 4096 }, () => {});
    assert.equal(sent[0].max_tokens, 32768);
});
