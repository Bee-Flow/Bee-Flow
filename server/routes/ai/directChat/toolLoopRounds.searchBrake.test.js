// @typecheck
/**
 * A tool round of a direct-chat turn: from the third round that looks something up on the web (a search or a page
 * read), the results of it the model reads end with the line that tells it to answer; the events the person's
 * screen gets do not carry it. The round's tools are timed for the turn's timing line.
 *
 * Run: cd server && node --require ./testUtils/registerFeatures.js --test routes/ai/directChat/toolLoopRounds.searchBrake.test.js
 */

'use strict';

const { test, after, beforeEach } = require('node:test');
const assert = require('node:assert');

const { emitted, seams, mkTurn, loop, call, lastContents } = require('./toolLoopRounds.testkit');
const { executeToolRound } = require('./toolLoopRounds');
const { ANSWER_NOW_NOTE } = require('../../../core/webSearch/searchBrake.mts');
const { timingLine } = require('../../../usecases/ai/directChat/turnTiming.mts');

const ENV = 'WEB_SEARCH_ROUNDS_BEFORE_NUDGE';
const saved = process.env[ENV];
beforeEach(() => { emitted.length = 0; delete process.env[ENV]; });
after(() => { if (saved === undefined) delete process.env[ENV]; else process.env[ENV] = saved; });

test('the first two lookup rounds of a turn read as they are; from the third, each search and page result ends with the note', async () => {
    const turn = mkTurn();
    assert.equal(turn.webSearchRounds, 0);

    // Round 1: two searches in one round count as one round.
    await executeToolRound(turn, loop, [call('agent_search', '# one'), call('agent_search', '# two')], { streamed: true, ...seams });
    assert.deepStrictEqual(lastContents(turn, 2), ['# one', '# two']);
    // A round without a search or a page read does not count; neither does a page that could not be read.
    await executeToolRound(turn, loop, [call('show_list', { shown: true })], { streamed: true, ...seams });
    await executeToolRound(turn, loop, [call('read_url', '{"error":"The page did not respond within 12 seconds."}')], { streamed: true, ...seams });
    assert.equal(turn.webSearchRounds, 1);
    // Round 2: a round that reads pages counts like a round that searches.
    await executeToolRound(turn, loop, [call('read_url', '{"url":"https://example.org/a","text":"page"}')], { streamed: true, ...seams });
    assert.deepStrictEqual(lastContents(turn), ['{"url":"https://example.org/a","text":"page"}']);
    assert.equal(turn.webSearchRounds, 2);

    // Round 3: the search and the page that answered get the note, another tool's result of the same round does not.
    await executeToolRound(turn, loop, [call('agent_search', '# four'), call('read_url', '{"text":"page 2"}'), call('show_list', { shown: true })], { streamed: true, ...seams });
    assert.deepStrictEqual(lastContents(turn, 3), [`# four\n\n${ANSWER_NOW_NOTE}`, `{"text":"page 2"}\n\n${ANSWER_NOW_NOTE}`, '{"shown":true}']);
    assert.deepStrictEqual(emitted.at(-1), ['# four', '{"text":"page 2"}', '{"shown":true}'], 'the screen gets the result without the note');
    assert.ok(turn.messages.every((m) => !('_toolResult' in m)), 'the internal fields stay off the prompt');

    await executeToolRound(turn, loop, [call('agent_search', '# five')], { streamed: false, ...seams });
    assert.deepStrictEqual(lastContents(turn), [`# five\n\n${ANSWER_NOW_NOTE}`]);
});

test('a failed search is left as it is, and WEB_SEARCH_ROUNDS_BEFORE_NUDGE moves or switches off the brake', async () => {
    const failed = JSON.stringify({ error: 'Search failed: down' });
    process.env[ENV] = '1';
    const early = mkTurn();
    await executeToolRound(early, loop, [call('agent_search', '# one')], { streamed: true, ...seams });
    await executeToolRound(early, loop, [call('agent_search', '# two'), call('agent_search', { error: 'Search failed: down' })], { streamed: true, ...seams });
    assert.deepStrictEqual(lastContents(early, 2), [`# two\n\n${ANSWER_NOW_NOTE}`, failed]);

    process.env[ENV] = '0';
    const never = mkTurn();
    for (let i = 0; i < 5; i += 1) await executeToolRound(never, loop, [call('agent_search', '# again')], { streamed: true, ...seams });
    assert.ok(never.messages.every((m) => /** @type {{ content: string }} */ (m).content === '# again'));
});

test('the tools of a round are timed for the timing line of the turn', async () => {
    const turn = mkTurn();
    await executeToolRound(turn, loop, [call('agent_search', '# one'), call('read_url', '# page')], { streamed: true, ...seams });
    assert.match(String(timingLine(turn.timing)), /rounds=1 roundMs=\[0\] tools=\[\[agent_search:\d+,read_url:\d+\]\]$/);
});

test('a round that ends moves the turn\'s browser ask on, and keeps that a page read failed', async () => {
    const turn = mkTurn();
    assert.deepStrictEqual(turn.browseAsk, { round: 0, notedRound: null, readFailed: false });
    await executeToolRound(turn, loop, [call('agent_search', '# one')], { streamed: true, ...seams });
    assert.deepStrictEqual(turn.browseAsk, { round: 1, notedRound: null, readFailed: false });
    await executeToolRound(turn, loop, [call('read_url', '{"error":"The page answered HTTP 403."}')], { streamed: true, ...seams });
    assert.deepStrictEqual(turn.browseAsk, { round: 2, notedRound: null, readFailed: true });
});
