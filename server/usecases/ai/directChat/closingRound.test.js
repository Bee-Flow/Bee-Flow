'use strict';

/**
 * The answer a chat turn still owes when its tool rounds are used up (./closingRound.mts): one more round in which
 * no tool may be called, told to answer now.
 *
 * Run: cd server && node --test usecases/ai/directChat/closingRound.test.js
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const { owesAnswer, closingGuard, closingOptions, CLOSING_NOTE } = require('./closingRound.mts');

test('a turn that stopped at the round cap with tool calls left owes an answer; one that finished or was left does not', () => {
    assert.equal(owesAnswer({ pendingToolCalls: 1, rounds: 15, maxRounds: 15, clientGone: false }), true);
    assert.equal(owesAnswer({ pendingToolCalls: 0, rounds: 15, maxRounds: 15, clientGone: false }), false, 'the model answered in its last round');
    assert.equal(owesAnswer({ pendingToolCalls: 2, rounds: 3, maxRounds: 15, clientGone: false }), false, 'stopped for another reason (a plan to approve)');
    assert.equal(owesAnswer({ pendingToolCalls: 1, rounds: 15, maxRounds: 15, clientGone: true }), false, 'nobody is reading');
});

test('the closing round keeps the tools defined and lets none be called, and says what the answer must hold', () => {
    const tools = [{ type: 'function', function: { name: 'office_edit' } }];
    const options = closingOptions({ maxTokens: 4096, previousResponseId: 'r1' }, tools);
    assert.deepEqual(options, { maxTokens: 4096, previousResponseId: undefined, tools, toolChoice: 'none' });
    assert.deepEqual(closingOptions({ maxTokens: 10 }, []), { maxTokens: 10, previousResponseId: undefined, tools: undefined, toolChoice: undefined });
    assert.equal(closingGuard(null), CLOSING_NOTE);
    assert.equal(closingGuard('Step 2 of 3.'), `Step 2 of 3.\n\n${CLOSING_NOTE}`);
    assert.match(CLOSING_NOTE, /language/);
    assert.match(CLOSING_NOTE, /version/);
    assert.match(CLOSING_NOTE, /never .*order of your steps/i);
});
