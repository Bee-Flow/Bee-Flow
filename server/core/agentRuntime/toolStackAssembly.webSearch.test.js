'use strict';

/**
 * The composer's Search the internet switch in an agent chat: off means no internet for that turn. The search, reading
 * or photographing a page and the browser all leave the stack, also when they arrive later in the turn (narrowToolsForTurn runs at both
 * points, see toolStackAssembly.lateTools.test.js).
 */

const { test } = require('node:test');
const assert = require('node:assert');

const { narrowToolsForTurn } = require('./toolStackAssembly');
const { dropWebSearchOnUpload } = require('./chatStream/preflightSteps');

const tool = (name) => ({ type: 'function', function: { name, description: name, parameters: { type: 'object', properties: {} } } });
const STACK = ['agent_search', 'read_url', 'web_screenshot', 'browse_web', 'set_reminder'].map(tool);
const names = (messageMetadata) => narrowToolsForTurn({ tools: STACK.map(t => ({ ...t })), agent: { config: {} }, agentId: 'a1', messageMetadata })
    .tools.map(t => t.function?.name);

test('web search off takes the search, reading a page and the browser out of the turn', () => {
    assert.deepStrictEqual(names({ webSearchEnabled: false }), ['set_reminder']);
});

test('web search on, or not said, keeps them', () => {
    assert.deepStrictEqual(names({ webSearchEnabled: true }), ['agent_search', 'read_url', 'web_screenshot', 'browse_web', 'set_reminder']);
    assert.deepStrictEqual(names({}), ['agent_search', 'read_url', 'web_screenshot', 'browse_web', 'set_reminder']);
});

test('the files-attached policy takes every way onto the internet out, not only the search', () => {
    const run = (messageMetadata, conversation = { messages: [] }) => dropWebSearchOnUpload({
        tools: STACK.map(t => ({ ...t })), disableSearchOnUpload: true, messageMetadata, conversation,
    }).map(t => t.function?.name);
    assert.deepStrictEqual(run({ attachments: [{ name: 'a.pdf' }] }), ['set_reminder']);
    assert.deepStrictEqual(run({}, { messages: [{ attachments: [{ name: 'b.pdf' }] }] }), ['set_reminder']);
    assert.deepStrictEqual(run({}), ['agent_search', 'read_url', 'web_screenshot', 'browse_web', 'set_reminder'], 'no file: nothing changes');
});
