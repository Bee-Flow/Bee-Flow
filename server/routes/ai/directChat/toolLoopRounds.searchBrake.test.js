// @typecheck
/**
 * A tool round of a direct-chat turn: from the third round that searches the web, the search results the model
 * reads end with the line that tells it to answer; the events the person's screen gets do not carry it. The
 * round's tools are timed for the turn's timing line.
 *
 * Run: cd server && node --require ./testUtils/registerFeatures.js --test routes/ai/directChat/toolLoopRounds.searchBrake.test.js
 */

'use strict';

const { test, after, beforeEach } = require('node:test');
const assert = require('node:assert');

/** @type {string[][]} what the screen was sent per round: the content of each result at that moment */
const emitted = [];
/** The round's seams: the tool that runs, the events to the screen and the person's connections. */
const seams = /** @type {any} */ ({
    run: async (/** @type {{ id: string, name: string, result: unknown }} */ call) => ({
        role: 'tool', tool_call_id: call.id, _toolName: call.name, _toolResult: call.result,
        content: typeof call.result === 'string' ? call.result : JSON.stringify(call.result),
    }),
    emit: (/** @type {unknown} */ _turn, /** @type {Array<{ content: string }>} */ results) => { emitted.push(results.map((r) => r.content)); },
    userAuthOf: async () => ({}),
});

const { executeToolRound } = require('./toolLoopRounds');
const { createTurnState } = require('./turnState');
const { ANSWER_NOW_NOTE } = require('../../../core/webSearch/searchBrake.mts');
const { timingLine } = require('../../../usecases/ai/directChat/turnTiming.mts');

const ENV = 'WEB_SEARCH_ROUNDS_BEFORE_NUDGE';
const saved = process.env[ENV];
beforeEach(() => { emitted.length = 0; delete process.env[ENV]; });
after(() => { if (saved === undefined) delete process.env[ENV]; else process.env[ENV] = saved; });

function mkTurn() {
    const turn = createTurnState(/** @type {any} */ ({ req: {}, res: {}, send: () => {}, clientAbort: new AbortController(), userId: 'u1', message: 'm' }));
    turn.messages = [];
    turn.adapter = /** @type {any} */ ({ name: 'openai' });
    return turn;
}
const loop = /** @type {any} */ ({ mkToolCtx: () => ({}) });
let n = 0;
/** @param {string} name @param {unknown} result */
const call = (name, result) => /** @type {any} */ ({ id: `c${++n}`, name, result });
/** @param {ReturnType<typeof mkTurn>} turn */
const lastContents = (turn, count = 1) => turn.messages.slice(-count).map((m) => /** @type {{ content: string }} */ (m).content);

test('the first two search rounds of a turn read as they are; from the third, each search result ends with the note', async () => {
    const turn = mkTurn();
    assert.equal(turn.webSearchRounds, 0);

    // Round 1: two searches in one round count as one round.
    await executeToolRound(turn, loop, [call('agent_search', '# one'), call('agent_search', '# two')], { streamed: true, ...seams });
    assert.deepStrictEqual(lastContents(turn, 2), ['# one', '# two']);
    // A round without a search does not count.
    await executeToolRound(turn, loop, [call('read_url', '# page')], { streamed: true, ...seams });
    await executeToolRound(turn, loop, [call('agent_search', '# three')], { streamed: true, ...seams });
    assert.deepStrictEqual(lastContents(turn), ['# three']);
    assert.equal(turn.webSearchRounds, 2);

    // Round 3 of searching: the search result gets the note, another tool's result of the same round does not.
    await executeToolRound(turn, loop, [call('agent_search', '# four'), call('read_url', '# page 2')], { streamed: true, ...seams });
    assert.deepStrictEqual(lastContents(turn, 2), [`# four\n\n${ANSWER_NOW_NOTE}`, '# page 2']);
    assert.deepStrictEqual(emitted.at(-1), ['# four', '# page 2'], 'the screen gets the result without the note');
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
