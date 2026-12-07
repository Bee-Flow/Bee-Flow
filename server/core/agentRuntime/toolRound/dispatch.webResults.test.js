// @typecheck
/**
 * The web results card in an agent chat: the context ./dispatch.js runs a tool call with gives the web search a
 * receiver that keeps each card for the stored answer (`messageMetadata._webSearches`) and sends it to the client as
 * `web_results`; ../finalizeTurn.js stores the cards on the answer as `webSearches`.
 *
 * Run: cd server && node --require ./testUtils/registerFeatures.js --test core/agentRuntime/toolRound/dispatch.webResults.test.js
 */

'use strict';

process.env.NODE_ENV = 'test';

require('../../../boot/featureModules');
const { test } = require('node:test');
const assert = require('node:assert');
const { dispatchToolCall } = require('./dispatch');
const { finalizeStreamTurn } = require('../finalizeTurn');

/** @returns {import('../../webSearch/searchCard.mts').WebSearchCard} */
const card = (/** @type {number} */ n) => ({
    query: 'q', mode: 'web', searchedAt: '2026-12-07T10:00:00.000Z',
    sources: Array.from({ length: n }, (_, i) => ({ url: `https://a.nl/${i}`, title: `T${i}`, host: 'a.nl' })),
});

async function contextOfCall() {
    /** @type {any} */
    let seen = null;
    /** @type {Array<[string, unknown]>} */
    const sent = [];
    const rc = /** @type {any} */ ({
        onEvent: (/** @type {string} */ e, /** @type {unknown} */ d) => { sent.push([e, d]); }, userAuth: {}, userId: 'u1', agent: { id: 'a1', config: {} }, agentId: 'a1',
        conversation: { id: 'c1', messages: [] }, messageMetadata: {}, _lentByToolCall: new Map(), _images: [], messages: [], durableMessages: [],
    });
    const deps = /** @type {any} */ ({
        toolDispatcher: () => ({ executeTool: async (/** @type {string} */ _n, /** @type {unknown} */ _a, /** @type {any} */ context) => { seen = context; return 'ok'; } }),
        mayLendOwnerConnection: () => false, connectionResolution: () => ({ isLendingEnabled: () => false }), integrationLogging: () => ({ logToolEgress: () => {} }),
    });
    await dispatchToolCall(rc, deps, /** @type {any} */ ({ toolCall: { id: 't1' }, toolName: 'agent_search', toolArgs: {}, fixedParams: null, policy: { _toolClass: 'external', _blockCats: new Set() } }));
    return { rc, context: seen, sent };
}

test('a card is kept on the turn and sent once as web_results; an empty card is neither', async () => {
    const { rc, context, sent } = await contextOfCall();
    const first = card(2);
    context.onWebResults(first);
    context.onWebResults(card(0));
    assert.deepStrictEqual(rc.messageMetadata._webSearches, [first]);
    assert.deepStrictEqual(sent.filter(([e]) => e === 'web_results'), [['web_results', { search: first }]]);
});

test('the stored answer keeps the cards; an answer without a search has no field', async () => {
    const base = {
        fullResponse: 'Here you go.', useNativeAdapter: true, onEvent: () => {},
        _emailDrafts: [], _calendarDrafts: [], _linkedInDrafts: [], _mapEmbeds: [], _audioFiles: [],
        _toolHistory: [], _kbSources: [], _thinkingParts: [], _thinking: '',
        conversation: { id: 'c1' }, messages: [], persistDurable: async () => {},
        memoryPolicy: { read: false, write: false, reason: 'chat_off' }, isEphemeral: false, agent: { id: 'a1', organization_id: 'org1', config: {} }, agentId: 'a1', userId: 'u1',
        guardrailViolation: null, processedUserMessage: 'hi', userMessage: 'hi', userAuth: {},
        extractMemoriesEnabled: false, validProjectId: null, modelToUse: 'm', toolCalls: [],
        _serializeConversationWrite: async (/** @type {unknown} */ _c, /** @type {() => unknown} */ fn) => fn(),
    };
    const searches = [card(1)];
    /** @type {any[]} */
    const withCard = [];
    await finalizeStreamTurn(/** @type {any} */ ({ ...base, durableMessages: withCard, messageMetadata: { _webSearches: searches } }));
    /** @type {any[]} */
    const plain = [];
    await finalizeStreamTurn(/** @type {any} */ ({ ...base, durableMessages: plain, messageMetadata: {} }));
    assert.deepStrictEqual(withCard.at(-1).webSearches, searches);
    assert.ok(!('webSearches' in plain.at(-1)));
});
