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

test('the closing round runs once at the cap: the last round kept, no tools to call, its asked-for tools dropped', async () => {
    const { answerIfOwed } = require('./closingRound.mts');
    const log = [];
    const turn = { streamToolCalls: [{ id: 't16' }], muteAssistantText: true, chatOptions: { maxTokens: 100 }, directChatTools: [{ function: { name: 'office_edit' } }] };
    const loop = { setVolatileGuard: (g) => log.push(['guard', g]), layoutVolatile: () => log.push(['layout']), traceStablePrefix: (l) => log.push(['trace', l]) };
    const io = {
        rounds: 15, maxRounds: 15, stepGuard: () => null, warn: () => {},
        closeRound: () => log.push(['close', turn.streamToolCalls.length]),
        stream: async (options) => { log.push(['stream', options.toolChoice]); turn.streamToolCalls = [{ id: 'asked-anyway' }]; },
    };
    assert.equal(await answerIfOwed(turn, loop, io), true);
    assert.deepEqual(log.map((e) => e[0]), ['close', 'guard', 'layout', 'trace', 'stream']);
    assert.deepEqual(log[0], ['close', 1], 'the narration of the last round is kept first');
    assert.deepEqual(log[4], ['stream', 'none']);
    assert.deepEqual(turn.streamToolCalls, [], 'a tool the closing round asked for anyway is never run');
    assert.equal(turn.muteAssistantText, false);
    assert.equal(await answerIfOwed(turn, loop, io), false, 'nothing pending: nothing owed');
});
