// @typecheck
/**
 * What parseMemoryResponse keeps from the model's answer. An instruction is
 * imperative by nature ("Write shorter answers"), so it is judged by the strict
 * rule the consolidation job uses, not by the task-verb filter that keeps task
 * requests out of the other types.
 *
 * Synthetic data.
 *
 * Run: cd server && node --test agents/memory/extractor.parse.test.js
 */

'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');

const { parseMemoryResponse } = require('./extractor');

/** @param {Array<Record<string, unknown>>} memories */
const answer = (memories) => JSON.stringify({ memories });

test('an imperative instruction is kept; a task-like preference is still filtered', () => {
    const kept = parseMemoryResponse(answer([
        { type: 'instruction', content: 'Write shorter answers and use bullet points', confidence: 0.9 },
        { type: 'instruction', content: 'Set the tone to formal in every reply', confidence: 0.9 },
        { type: 'preference', content: 'Create a diabetes diet plan', confidence: 0.9 },
        { type: 'fact', content: 'Fix the login bug', confidence: 0.9 },
    ]));
    assert.deepEqual(kept.map((m) => [m.type, m.content]), [
        ['instruction', 'Write shorter answers and use bullet points'],
        ['instruction', 'Set the tone to formal in every reply'],
    ]);
});

test('an instruction that is certainly not one is still dropped', () => {
    const kept = parseMemoryResponse(answer([
        { type: 'instruction', content: 'Include:', confidence: 0.9 },
        { type: 'instruction', content: 'ik zie het niet', confidence: 0.9 },
        { type: 'instruction', content: 'Always answer in Dutch', confidence: 0.5 },
    ]));
    assert.deepEqual(kept, []);
});
