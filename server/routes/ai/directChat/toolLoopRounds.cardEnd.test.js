// @typecheck
/**
 * A round of a direct-chat turn that only showed cards, after the answer's text, ends the turn: no further model
 * round runs (usecases/ai/directChat/cardTurnEnd.mts). Every other round goes on as before, and what the turn
 * stores reads back as an ordinary answer on the next turn, for every provider.
 *
 * Run: cd server && node --require ./testUtils/registerFeatures.js --test routes/ai/directChat/toolLoopRounds.cardEnd.test.js
 */

'use strict';

const { test, afterEach } = require('node:test');
const assert = require('node:assert');

const { seams, mkTurn, loop, call } = require('./toolLoopRounds.testkit');
const { runStreamedToolRounds } = require('./toolLoopRounds');

const ENV = 'CHAT_END_TURN_AFTER_CARD';
afterEach(() => { delete process.env[ENV]; });

/** What a card tool hands back when its card is shown (core/conversation/a2uiWidgets.mts). */
const shown = (surfaceId = 's1') => ({ _action: 'a2ui', _messages: [{ createSurface: { surfaceId } }], shown: true, surfaceIds: [surfaceId], note: 'The interface is shown.' });
const TEXT = 'It stays dry today, with sun in the afternoon.';

/**
 * A turn whose model round just ended with `text` and `calls`; `streams` counts the model rounds that follow.
 * @param {string} text @param {unknown[]} calls @param {Record<string, unknown>} [over]
 */
function turnAfterRound(text, calls, over = {}) {
    const { createDisplaySegments } = require('../../../usecases/ai/directChat/displaySegments');
    const turn = mkTurn({ fullContent: text, streamToolCalls: calls, directChatTools: [], streamContentFlush: () => {}, chatOptions: {}, displaySegments: createDisplaySegments(),
        sessionSkills: [], activatedSessionSkillIds: [], completedSessionSkillIds: [], activatedToolGroups: new Set(), activatedLibrarySkillIds: [], ...over });
    const streams = { count: 0 };
    turn.adapter = /** @type {any} */ ({ name: 'openai', stream: async () => { streams.count += 1; turn.fullContent += 'A closing sentence.'; } });
    return { turn, streams };
}
const run = (/** @type {ReturnType<typeof mkTurn>} */ turn) => runStreamedToolRounds(turn, loop, /** @type {any} */ (() => {}), seams);

test('text and then a card in one round: the turn ends there, with the text it wrote', async () => {
    const { turn, streams } = turnAfterRound(TEXT, [call('show_forecast', shown())], { lastResponseId: 'resp_with_calls' });
    await run(turn);
    assert.equal(streams.count, 0, 'no further model round');
    assert.equal(turn.fullContent, TEXT);
    assert.deepStrictEqual(turn.streamToolCalls, []);
    assert.equal(turn.endedOnCard, true);
    // The provider's stored response ends on calls it never got an answer to: the next turn does not chain to it.
    assert.equal(turn.lastResponseId, null);
});

test('cards alone after text of an earlier round end the turn too, whichever card tools they are', async () => {
    const { turn, streams } = turnAfterRound('', [call('show_list', shown('s1')), call('show_ui', shown('s2')), call('show_visual', shown('s3'))]);
    turn.displaySegments.onRoundEnd('I looked up three restaurants for you.');
    await run(turn);
    assert.equal(streams.count, 0);
    assert.equal(turn.endedOnCard, true);
});

test('the turn goes on as before without text, after a card that failed, and when another tool ran in the round', async () => {
    /** @type {Array<[string, string, unknown[]]>} */
    const rounds = [
        ['a card and no text yet', '', [call('show_forecast', shown())]],
        ['a card that was not shown', TEXT, [call('show_forecast', { error: 'The interface was not shown: it did not pass validation.' })]],
        ['one of two cards failed', TEXT, [call('show_list', shown()), call('show_chart', { error: 'no data' })]],
        ['a search next to the card', TEXT, [call('agent_search', '# results'), call('show_list', shown())]],
        ['a visual that lost a part', TEXT, [call('show_visual', { ...shown(), result: 'Removed: one script.' })]],
        ['no card at all', TEXT, [call('read_url', '{"text":"page"}')]],
    ];
    for (const [name, text, calls] of rounds) {
        const { turn, streams } = turnAfterRound(text, calls);
        await run(turn);
        assert.equal(streams.count, 1, name);
        assert.equal(turn.endedOnCard, false, name);
    }
});

test('CHAT_END_TURN_AFTER_CARD=0 switches it off', async () => {
    process.env[ENV] = '0';
    const { turn, streams } = turnAfterRound(TEXT, [call('show_forecast', shown())]);
    await run(turn);
    assert.equal(streams.count, 1);
});

test('a turn that ended on a card stores an ordinary answer: the next turn sends no tool call without its result, to any provider', async () => {
    const { turn } = turnAfterRound(TEXT, [call('show_forecast', shown())], { lastResponseId: 'resp_with_calls', modelId: 'model-1' });
    await run(turn);

    const { settleStreamedContent } = require('../../../usecases/ai/directChat/finalizeContent');
    const { buildAssistantRow, buildUpdateMeta } = require('../../../usecases/ai/directChat/finalizeRows');
    turn.fullContent = settleStreamedContent(turn);
    const row = buildAssistantRow(/** @type {any} */ (turn));
    assert.equal(row.content, TEXT);
    assert.equal('tool_calls' in row, false);
    // The stored chain is cleared, so the next turn sends the whole conversation and not only its last message.
    assert.deepStrictEqual(buildUpdateMeta(turn), { lastResponseId: null, lastResponseModel: 'model-1' });

    /** @type {any[]} */
    const next = [{ role: 'system', content: 'You are helpful.' }];
    await require('./promptHistory').appendHistory(next, /** @type {any} */ ([{ role: 'user', content: 'Weather today?' }, row]), 'u1');
    next.push({ role: 'user', content: 'And tomorrow?' });
    assert.deepStrictEqual(next.map((m) => [m.role, m.content]), [
        ['system', 'You are helpful.'], ['user', 'Weather today?'], ['assistant', TEXT], ['user', 'And tomorrow?'],
    ]);

    const { sanitizeMessages } = require('../../../utils/messageUtils');
    const wire = sanitizeMessages(next);
    const sent = JSON.stringify([
        new (require('../../../core/providers/claude'))().normalizeMessages(wire),
        new (require('../../../core/providers/openai'))().toResponsesInput(wire),
        new (require('../../../core/providers/mistral'))().normalizeMessages(wire),
    ]);
    for (const part of ['tool_use', 'tool_result', 'function_call', 'tool_calls', 'toolCalls', '"role":"tool"']) {
        assert.equal(sent.includes(part), false, `${part} in the next request`);
    }
});
