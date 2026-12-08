// @typecheck
/**
 * The direct-chat tool context gives the web search a receiver for its card (core/webSearch/searchCard.mts): each
 * card that has something joins the turn's `webSearches` (stored with the answer) and goes to the client as one
 * `web_results` event.
 *
 * Run: cd server && node --require ./testUtils/registerFeatures.js --test routes/ai/directChat/toolContext.webResults.test.js
 */

const test = require('node:test');
const assert = require('node:assert');

process.env.NODE_ENV = 'test';

const { createToolContextFactory } = require('./toolContext');
const { buildDispatchOptions } = require('../../../usecases/ai/directChat/toolExecPayloads');

/** @returns {import('../../../core/webSearch/searchCard.mts').WebSearchCard} */
const card = (/** @type {number} */ n) => ({
    query: 'q', mode: 'web', searchedAt: '2026-12-07T10:00:00.000Z',
    sources: Array.from({ length: n }, (_, i) => ({ url: `https://a.nl/${i}`, title: `T${i}`, host: 'a.nl' })),
});

test('a card joins the turn and is sent once as web_results; an empty card is neither', () => {
    /** @type {Array<[string, unknown]>} */
    const sent = [];
    const turn = /** @type {any} */ ({
        userId: 'ann', a2uiUi: false, req: { session: {} }, directChatTools: [], webSearches: [],
        send: (/** @type {string} */ event, /** @type {unknown} */ data) => { sent.push([event, data]); },
    });
    const ctx = createToolContextFactory(turn)({ userAuth: /** @type {any} */ (null), streamed: true });
    const options = buildDispatchOptions(ctx, null);
    assert.strictEqual(typeof options.onWebResults, 'function');
    const first = card(2);
    options.onWebResults(first);
    options.onWebResults(card(0));
    assert.deepStrictEqual(turn.webSearches, [first]);
    assert.deepStrictEqual(sent, [['web_results', { search: first }]]);
});

test('the update with late pictures is sent again as web_results and kept on the turn\'s card before the answer is stored', async () => {
    /** @type {Array<[string, unknown]>} */
    const sent = [];
    const turn = /** @type {any} */ ({
        userId: 'ann', a2uiUi: false, req: { session: {} }, directChatTools: [], webSearches: [],
        send: (/** @type {string} */ event, /** @type {unknown} */ data) => { sent.push([event, structuredClone(data)]); },
    });
    const options = buildDispatchOptions(createToolContextFactory(turn)({ userAuth: /** @type {any} */ (null), streamed: true }), null);
    const first = card(2);
    const image = { url: '/api/storage/file/users/ann/images/web-a.png', width: 1, height: 1 };
    options.onWebResults(first, Promise.resolve({ ...first, sources: [{ ...first.sources[0], image }, first.sources[1]] }));
    await require('../../../core/webSearch/searchCard.mts').webSearchesSettled(turn.webSearches);
    assert.strictEqual(sent.length, 2);
    assert.deepStrictEqual(/** @type {any} */ (sent[1][1]).search.sources[0].image, image);
    assert.deepStrictEqual(turn.webSearches[0].sources[0].image, image);
});
