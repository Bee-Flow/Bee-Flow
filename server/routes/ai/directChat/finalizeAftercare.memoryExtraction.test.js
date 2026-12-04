/**
 * What a direct-chat turn hands the memory extractor.
 *
 * A message the Privacy Shield tokenised goes to the extractor as the chat
 * model got it, together with the way back to the values. A message without
 * tokens goes as it is. The extractor and the token map go in through deps.
 *
 * Run: cd server && node --test routes/ai/directChat/finalizeAftercare.memoryExtraction.test.js
 */

'use strict';

const { test, beforeEach } = require('node:test');
const assert = require('node:assert');
const { extractTurnMemories } = require('./finalizeAftercare');

/** @type {any[][]} */
let calls = [];
/** @type {Record<string, string>} */
let tokenMap = {};
const deps = {
    memoryExtractor: { extractFromConversation: async (/** @type {any[]} */ ...args) => { calls.push(args); return []; } },
    getConversationTokenMap: () => tokenMap,
};

const turn = (/** @type {Record<string, unknown>} */ over = {}) => ({
    req: { body: {} }, userId: 'u1', convId: 'c1', moderationViolation: false, memoryPolicy: { write: true },
    userOrgForTiers: 'org-1', extractMemoriesEnabled: false, validProjectId: null,
    messages: [{ role: 'user', content: 'My contact is Lieke Hoekstra' }],
    ...over,
});

beforeEach(() => { calls = []; tokenMap = {}; });

test('a tokenised message goes to the extractor with its tokens, and with the way back', async () => {
    tokenMap = { '[person_1]': 'Lieke Hoekstra' };
    await extractTurnMemories(turn({ tokenizedMessage: 'My contact is [person_1]' }), deps);

    assert.strictEqual(calls.length, 1);
    const [userId, agentId, messages, convId, projectId, orgId, options] = calls[0];
    assert.deepStrictEqual([userId, agentId, convId, projectId, orgId], ['u1', null, 'c1', null, 'org-1']);
    assert.deepStrictEqual(messages, [{ role: 'user', content: 'My contact is [person_1]' }]);
    assert.strictEqual(options.restore('[person_1] plans the meetings'), 'Lieke Hoekstra plans the meetings');
});

test('a message without tokens goes as it is, with nothing to put back', async () => {
    await extractTurnMemories(turn({ tokenizedMessage: 'I meet the printer on Tuesday mornings' }), deps);
    const [, , messages, , , , options] = calls[0];
    assert.deepStrictEqual(messages, [{ role: 'user', content: 'I meet the printer on Tuesday mornings' }]);
    assert.strictEqual(options.restore, null);
});

test('memory writing off: the extractor is not called', async () => {
    await extractTurnMemories(turn({ memoryPolicy: { write: false, reason: 'paused' }, tokenizedMessage: 'x' }), deps);
    assert.strictEqual(calls.length, 0);
});
