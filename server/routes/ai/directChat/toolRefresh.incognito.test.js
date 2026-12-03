/**
 * A library skill activated mid-turn widens a direct chat's tools with its apps' tools (./toolRefresh.js). In an
 * incognito chat the tools that keep something (core/conversation/incognito.mts) stay out then too.
 *
 * Run: cd server && node --test routes/ai/directChat/toolRefresh.incognito.test.js
 */

'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { makeSwaps } = require('../../../testUtils/swaps');
const { onSkillsActivated } = require('./toolRefresh');

/** @param {string} name */
const tool = (name) => ({ type: 'function', function: { name, description: name, parameters: { type: 'object', properties: {} } } });

/** @param {boolean} incognito */
const turnOf = (incognito) => ({
    req: { session: {} }, userId: 'u1', convId: null, incognito,
    skillApps: { allowedApps: [], dynamicSkillApps: new Map([['skill-1', ['webpages']]]) },
    activatedLibrarySkillIds: [], directChatTools: [tool('agent_search')], baseDirectToolNames: new Set(['agent_search']),
});

test('a skill activated in an incognito chat brings no tool that keeps something; elsewhere it brings them all', async () => {
    const swaps = makeSwaps();
    swaps.swap(require('../../../core/integrations/integrationTools'), 'getIntegrationTools', async () => ({ tools: [tool('webpages_list'), tool('webpage_file_write')] }));
    try {
        const incognito = turnOf(true);
        assert.deepStrictEqual((await onSkillsActivated(/** @type {any} */ (incognito), ['skill-1'])).addedTools, ['webpages_list']);
        assert.deepStrictEqual(incognito.directChatTools.map((t) => t.function.name), ['agent_search', 'webpages_list']);
        const normal = turnOf(false);
        assert.deepStrictEqual((await onSkillsActivated(/** @type {any} */ (normal), ['skill-1'])).addedTools, ['webpages_list', 'webpage_file_write']);
    } finally { swaps.restore(); }
});
