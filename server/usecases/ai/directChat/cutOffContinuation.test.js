/**
 * Direct chat after a primary reply that stopped at the output cap
 * (./cutOffContinuation.mts), driven with fake rounds:
 *   - text is continued until the answer ends, and the pieces are one answer;
 *   - a repeat the model starts with is dropped and the bubble replaced;
 *   - when the continuations are spent the turn is marked and says so;
 *   - a reply cut off before any text re-runs once with the model's maximum.
 *
 * Run: cd server && node --test usecases/ai/directChat/cutOffContinuation.test.js
 */

'use strict';

const { test } = require('node:test');
const assert = require('node:assert');
const { primaryToTheEnd } = require('./cutOffContinuation.mts');

/** A turn and rounds that each append `pieces[i]` and stop with `stops[i]`. */
function scenario(pieces, stops, { modelId = 'claude-haiku-4-5', maxTokens = 4096 } = {}) {
    /** @type {Array<[string, Record<string, unknown>]>} */
    const sent = [];
    /** @type {Array<Record<string, unknown> | null>} */
    const options = [];
    const turn = {
        streamToolCalls: [], fullContent: '', modelId, chatOptions: { maxTokens }, messages: [], directChatTools: [],
        streamUsage: /** @type {{ stop_reason?: string } | null} */ (null), lengthLimited: false,
        send: (/** @type {string} */ e, /** @type {Record<string, unknown>} */ d) => { sent.push([e, d]); },
    };
    let i = 0;
    const round = (/** @type {Record<string, unknown> | null} */ opts) => {
        options.push(opts);
        turn.fullContent += pieces[i] ?? '';
        turn.streamUsage = { stop_reason: stops[i] ?? 'end_turn' };
        i += 1;
        return Promise.resolve();
    };
    const steps = { primary: () => round(null), stream: (/** @type {Record<string, unknown>} */ o) => round(o), logUsage: async () => {} };
    return { turn, sent, options, run: () => primaryToTheEnd(turn, steps) };
}

test('an answer cut off twice is continued into one answer', async () => {
    const s = scenario(['Part one, ', 'part two, ', 'the end.'], ['max_tokens', 'max_tokens', 'end_turn']);
    await s.run();
    assert.strictEqual(s.turn.fullContent, 'Part one, part two, the end.');
    assert.strictEqual(s.options.length, 3);
    assert.strictEqual(s.turn.lengthLimited, false);
    const notes = s.turn.messages.filter((/** @type {{ role?: string }} */ m) => m.role === 'user');
    assert.strictEqual(notes.length, 2, 'one prompt-only note per continuation');
    assert.strictEqual(s.options[1]?.previousResponseId, undefined, 'the whole history, no chained id');
});

test('a repeat at the seam is dropped and the bubble replaced', async () => {
    const before = 'The quarterly report covers revenue, costs and the outlook';
    const s = scenario([before, ' costs and the outlook for next year.'], ['length', 'stop']);
    await s.run();
    assert.strictEqual(s.turn.fullContent, `${before} for next year.`);
    assert.deepStrictEqual(s.sent.at(-1), ['content_replace', { text: `${before} for next year.` }]);
});

test('spent continuations mark the turn and say so', async () => {
    const saved = process.env.CHAT_LENGTH_CONTINUATIONS;
    try {
        process.env.CHAT_LENGTH_CONTINUATIONS = '1';
        const s = scenario(['One ', 'two '], ['max_tokens', 'max_tokens']);
        await s.run();
        assert.strictEqual(s.turn.lengthLimited, true);
        assert.ok(s.sent.some(([e]) => e === 'length_limit'));
        assert.strictEqual(s.turn.fullContent, 'One two ');
    } finally {
        if (saved === undefined) delete process.env.CHAT_LENGTH_CONTINUATIONS;
        else process.env.CHAT_LENGTH_CONTINUATIONS = saved;
    }
});

test('a reply cut off before any text re-runs once with the model maximum', async () => {
    const s = scenario(['', 'The document is ready.'], ['max_tokens', 'end_turn'], { maxTokens: 16384 });
    await s.run();
    assert.strictEqual(s.turn.chatOptions.maxTokens, 64_000);
    assert.strictEqual(s.options[1], null, 'the primary round again');
    assert.strictEqual(s.turn.fullContent, 'The document is ready.');
});

test('a finished answer is left alone', async () => {
    const s = scenario(['Done.'], ['end_turn']);
    await s.run();
    assert.strictEqual(s.options.length, 1);
    assert.deepStrictEqual(s.sent, []);
});
