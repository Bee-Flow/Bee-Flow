'use strict';

/**
 * The composer's Search the internet switch in an agent chat: off means no internet for that turn. The search, reading
 * a page and the browser all leave the stack, also when they arrive later in the turn (narrowToolsForTurn runs at both
 * points, see toolStackAssembly.lateTools.test.js).
 */

const { test } = require('node:test');
const assert = require('node:assert');

const { narrowToolsForTurn } = require('./toolStackAssembly');

const tool = (name) => ({ type: 'function', function: { name, description: name, parameters: { type: 'object', properties: {} } } });
const STACK = ['agent_search', 'read_url', 'browse_web', 'set_reminder'].map(tool);
const names = (messageMetadata) => narrowToolsForTurn({ tools: STACK.map(t => ({ ...t })), agent: { config: {} }, agentId: 'a1', messageMetadata })
    .tools.map(t => t.function?.name);

test('web search off takes the search, reading a page and the browser out of the turn', () => {
    assert.deepStrictEqual(names({ webSearchEnabled: false }), ['set_reminder']);
});

test('web search on, or not said, keeps them', () => {
    assert.deepStrictEqual(names({ webSearchEnabled: true }), ['agent_search', 'read_url', 'browse_web', 'set_reminder']);
    assert.deepStrictEqual(names({}), ['agent_search', 'read_url', 'browse_web', 'set_reminder']);
});
