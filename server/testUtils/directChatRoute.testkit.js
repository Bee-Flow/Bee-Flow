// @typecheck
/**
 * Shared seams of the direct-chat route tests that run the real turn pipeline on PGlite
 * (routes/ai/directChat/streamTurn.incognito.test.js, researchTurn.test.js):
 *
 *   swapFakeProvider(swaps, adapter);   // every model resolves to `fake-model` on `adapter`
 *   tool('agent_search');               // a tool definition as the tool stack holds it
 *
 * Swap before the route loads: the turn's modules destructure these when they are required.
 */

'use strict';

/** @param {string} name */
const tool = (name) => ({ type: 'function', function: { name, description: name, parameters: { type: 'object', properties: {} } } });

/**
 * The AI config, the provider lookup and the adapter factory, on their module objects.
 * @param {ReturnType<typeof import('./swaps').makeSwaps>} swaps
 * @param {unknown} adapter
 */
function swapFakeProvider(swaps, adapter) {
    const aiAgent = require('../core/aiAgent');
    swaps.swap(aiAgent, 'getAIConfig', async () => ({ model: 'fake-model', piiDetectionEnabled: false }));
    swaps.swap(aiAgent, 'getProviderForModel', async () => ({ providerType: 'fake', providerName: 'Fake', url: 'http://fake.invalid', apiKey: 'k', model: 'fake-model' }));
    swaps.swap(require('../core/providers'), 'getAdapter', () => adapter);
}

module.exports = { tool, swapFakeProvider };
