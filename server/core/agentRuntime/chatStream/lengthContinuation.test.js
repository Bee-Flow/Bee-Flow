/**
 * What a chat turn does with a round cut off at the output cap
 * (./lengthContinuation.mts):
 *   - text: continue, up to CHAT_LENGTH_CONTINUATIONS times, then mark the
 *     answer as cut off;
 *   - no text (cut off inside a tool call): one re-run with the model's
 *     maximum, and only when that is more room than the round had;
 *   - the pieces join into one answer without the repeat a model may start with.
 *
 * Run: cd server && node --test core/agentRuntime/chatStream/lengthContinuation.test.js
 */

'use strict';

const { test } = require('node:test');
const assert = require('node:assert');
const {
    CONTINUE_NOTE, continuationMessages, joinContinuation, maxContinuations, newCutOffState, nextAfterCutOff,
} = require('./lengthContinuation.mts');

test('a cut-off answer with text continues, then is marked cut off when the continuations are spent', () => {
    const saved = process.env.CHAT_LENGTH_CONTINUATIONS;
    try {
        process.env.CHAT_LENGTH_CONTINUATIONS = '2';
        const s = newCutOffState();
        assert.deepStrictEqual(nextAfterCutOff(s, { content: 'Part one, ', roundMaxTokens: 4096, raiseTo: 64000 }), { step: 'continue' });
        assert.deepStrictEqual(nextAfterCutOff(s, { content: 'part two, ', roundMaxTokens: 4096, raiseTo: 64000 }), { step: 'continue' });
        assert.strictEqual(s.text, 'Part one, part two, ');
        assert.deepStrictEqual(nextAfterCutOff(s, { content: 'part three', roundMaxTokens: 4096, raiseTo: 64000 }), { step: 'settle' });
        assert.strictEqual(s.limited, true);
    } finally {
        if (saved === undefined) delete process.env.CHAT_LENGTH_CONTINUATIONS;
        else process.env.CHAT_LENGTH_CONTINUATIONS = saved;
    }
});

test('continuation is on by default and 0 turns it off', () => {
    const saved = process.env.CHAT_LENGTH_CONTINUATIONS;
    try {
        delete process.env.CHAT_LENGTH_CONTINUATIONS;
        assert.strictEqual(maxContinuations(), 3);
        process.env.CHAT_LENGTH_CONTINUATIONS = '0';
        const s = newCutOffState();
        assert.deepStrictEqual(nextAfterCutOff(s, { content: 'text', roundMaxTokens: 4096, raiseTo: 64000 }), { step: 'settle' });
        assert.strictEqual(s.limited, true);
    } finally {
        if (saved === undefined) delete process.env.CHAT_LENGTH_CONTINUATIONS;
        else process.env.CHAT_LENGTH_CONTINUATIONS = saved;
    }
});

test('a round cut off before any text re-runs once with more room', () => {
    const s = newCutOffState();
    assert.deepStrictEqual(nextAfterCutOff(s, { content: '', roundMaxTokens: 16384, raiseTo: 64000 }), { step: 'raise' });
    assert.deepStrictEqual(nextAfterCutOff(s, { content: '  ', roundMaxTokens: 64000, raiseTo: 64000 }), { step: 'settle' }, 'once per turn');
    const full = newCutOffState();
    assert.deepStrictEqual(nextAfterCutOff(full, { content: '', roundMaxTokens: 64000, raiseTo: 64000 }), { step: 'settle' }, 'no more room to give');
    const unknown = newCutOffState();
    assert.deepStrictEqual(nextAfterCutOff(unknown, { content: '', roundMaxTokens: null, raiseTo: 64000 }), { step: 'settle' }, 'a round that sent no cap cannot be raised');
});

test('the prompt-only pair carries the partial text and the note', () => {
    assert.deepStrictEqual(continuationMessages('Half a sen'), [
        { role: 'assistant', content: 'Half a sen' },
        { role: 'user', content: CONTINUE_NOTE },
    ]);
});

test('joining drops a repeat at the seam and a restart from the top', () => {
    assert.strictEqual(joinContinuation('Half a sen', 'tence and more.'), 'Half a sentence and more.');
    const before = 'The quarterly report covers revenue, costs and the outlook for the next quarter';
    assert.strictEqual(joinContinuation(before, 'costs and the outlook for the next quarter, in detail.'), `${before}, in detail.`);
    assert.strictEqual(joinContinuation(before, `${before} and beyond.`), `${before} and beyond.`);
    assert.strictEqual(joinContinuation('', 'only'), 'only');
    assert.strictEqual(joinContinuation('only', ''), 'only');
});
