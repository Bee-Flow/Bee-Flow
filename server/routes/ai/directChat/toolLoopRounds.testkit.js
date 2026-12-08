// @typecheck
/**
 * A direct-chat turn for tests of its tool rounds (./toolLoopRounds.js): the turn state with nothing behind it, and
 * the seams of a round, so a test names the tools a round called and what each handed back.
 *
 *   mkTurn(over)            a turn state with an empty prompt and an adapter that is never called
 *   loop                    the tool loop's own object, with nothing to lay out
 *   call(name, result)      a tool call of a round that "runs" by handing back `result`
 *   seams                   run / emit / userAuthOf for executeToolRound; `emitted` holds what the screen was sent
 *   lastContents(turn, n)   what the model reads of the last n tool results
 */

'use strict';

const { createTurnState } = require('./turnState');

/** @typedef {Parameters<typeof import('./toolLoopRounds').executeToolRound>} RoundArgs what a round is run with */

/** @type {string[][]} what the screen was sent per round: the content of each result at that moment */
const emitted = [];

/** The round's seams: the tool that runs, the events to the screen and the person's connections. */
const seams = /** @type {Omit<RoundArgs[3], 'streamed'>} */ (/** @type {unknown} */ ({
    run: async (/** @type {{ id: string, name: string, result: unknown }} */ toolCall) => ({
        role: 'tool', tool_call_id: toolCall.id, _toolName: toolCall.name, _toolResult: toolCall.result,
        content: typeof toolCall.result === 'string' ? toolCall.result : JSON.stringify(toolCall.result),
    }),
    emit: (/** @type {unknown} */ _turn, /** @type {Array<{ content: string }>} */ results) => { emitted.push(results.map((r) => r.content)); },
    userAuthOf: async () => ({}),
}));

/** @param {Record<string, unknown>} [over] fields of the turn the test sets itself */
function mkTurn(over = {}) {
    const turn = createTurnState(/** @type {Parameters<typeof createTurnState>[0]} */ (/** @type {unknown} */ ({ req: {}, res: {}, send: () => {}, clientAbort: new AbortController(), userId: 'u1', message: 'm' })));
    turn.messages = [];
    turn.adapter = /** @type {typeof turn.adapter} */ (/** @type {unknown} */ ({ name: 'openai' }));
    return Object.assign(turn, over);
}

const loop = /** @type {RoundArgs[1]} */ (/** @type {unknown} */ ({ mkToolCtx: () => ({}), setVolatileGuard: () => {}, layoutVolatile: () => {}, traceStablePrefix: () => {} }));

let n = 0;
/** @param {string} name @param {unknown} result */
const call = (name, result) => /** @type {RoundArgs[2][number]} */ (/** @type {unknown} */ ({ id: `c${++n}`, name, result, function: { name, arguments: '{}' } }));

/** @param {ReturnType<typeof mkTurn>} turn */
const lastContents = (turn, count = 1) => turn.messages.slice(-count).map((m) => /** @type {{ content: string }} */ (m).content);

module.exports = { emitted, seams, mkTurn, loop, call, lastContents };
