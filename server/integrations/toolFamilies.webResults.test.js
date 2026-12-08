// @typecheck strict
/**
 * The agent_search family hands the chat's web results receiver (`onWebResults`, set by direct and agent chat only)
 * to the search as `onResults`, with the member the pictures are kept for; without a receiver the search runs as before.
 *
 * Run: cd server && node --require ./testUtils/registerFeatures.js --test integrations/toolFamilies.webResults.test.js
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');

// Patched BEFORE toolFamilies loads: it binds executeWebSearch at require time.
const agentSearch = require('./agentSearchTools');
/** @type {Array<{ args: unknown, ctx: any }>} */
const calls = [];
agentSearch.executeWebSearch = async (_n, args, ctx) => { calls.push({ args, ctx }); return 'answer'; };

const { INTEGRATION_TOOL_FAMILIES } = require('./toolFamilies');
const family = /** @type {NonNullable<(typeof INTEGRATION_TOOL_FAMILIES)[number]>} */ (INTEGRATION_TOOL_FAMILIES.find((f) => f.name === 'agent_search'));

test('the chat\'s receiver goes along as onResults', async () => {
    calls.length = 0;
    const onWebResults = () => {};
    const out = await family.execute('agent_search', { query: 'q' }, /** @type {any} */ ({ userId: 'u1', askerUserId: 'u2', onWebResults }));
    assert.equal(out, 'answer');
    assert.equal(calls[0].ctx.onResults, onWebResults);
    assert.deepEqual(calls[0].ctx.imageOwner, { userId: 'u2', incognito: false });
});

test('without a receiver the search gets none', async () => {
    calls.length = 0;
    await family.execute('agent_search', { query: 'q' }, /** @type {any} */ ({ userId: 'u1', incognito: true }));
    assert.equal(calls[0].ctx.onResults, null);
    assert.deepEqual(calls[0].ctx.imageOwner, { userId: 'u1', incognito: true });
});
