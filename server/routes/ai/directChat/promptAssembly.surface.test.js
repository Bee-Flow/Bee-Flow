// @ts-check
/**
 * The stable head of the direct-chat prompt carries the card and form rules (core/conversation/surfaceGuidance.mts)
 * after the writing style and the reply language, for the default prompt AND for an organisation's own prompt, and
 * only when the tools are offered.
 *
 * Run: cd server && node --require ./testUtils/registerFeatures.js --test routes/ai/directChat/promptAssembly.surface.test.js
 */
'use strict';

process.env.NODE_ENV = 'test';

const { test } = require('node:test');
const assert = require('node:assert');

/** The organisation's own prompt, or null for the default. */
let customPrompt = /** @type {string | null} */ (null);
const getConfig = async (/** @type {string} */ key) => (key === 'direct_chat_system_prompt' ? customPrompt : null);

const { basePromptFor } = require('./promptAssembly');
const { SURFACE_GUIDANCE, ASK_ONLY_GUIDANCE, surfaceGuidanceFor } = require('../../../core/conversation/surfaceGuidance.mts');
const { addA2uiTool } = require('../../../core/conversation/a2uiTool.mts');
const { addAskFormTool } = require('../../../core/conversation/askForm.mts');

/** @param {{ ask?: boolean, a2ui?: boolean }} offered */
function toolsOf({ ask = false, a2ui = false }) {
    /** @type {Array<{ function?: { name?: unknown } }>} */
    const tools = [{ function: { name: 'web_search' } }];
    addAskFormTool(tools, ask);
    addA2uiTool(tools, a2ui);
    return tools;
}

const base = (/** @type {Array<{ function?: { name?: unknown } }>} */ tools) => basePromptFor({ requestSystemPrompt: null, notebooksEnabled: false, tools, getConfig });
/** The card rules of direct chat: a card ends the turn there (usecases/ai/directChat/cardTurnEnd.mts). */
const CARD_RULES = surfaceGuidanceFor(toolsOf({ ask: true, a2ui: true }), { cardEndsTurn: true });

test('with the surface tools the default prompt ends with style, then language, then the card rules', async () => {
    customPrompt = null;
    const prompt = await base(toolsOf({ ask: true, a2ui: true }));
    assert.ok(prompt.endsWith(CARD_RULES), 'the block closes the stable head');
    assert.match(prompt, /A card ends your turn: /);
    const at = ['## Writing style', '## Reply language', '## Cards, charts and forms'].map((h) => prompt.indexOf(h));
    assert.ok(at[0] > 0 && at[0] < at[1] && at[1] < at[2], `in order: ${at.join(', ')}`);
    assert.equal(prompt.split('## Cards, charts and forms').length, 2, 'once');
});

test('an organisation\'s own prompt keeps the card rules', async () => {
    customPrompt = 'You are the assistant of Example BV. Answer briefly.';
    const prompt = await base(toolsOf({ ask: true, a2ui: true }));
    assert.ok(prompt.startsWith(customPrompt));
    assert.ok(prompt.endsWith(CARD_RULES));
    assert.ok(prompt.indexOf('## Reply language') < prompt.indexOf('## Cards, charts and forms'));
});

test('without the tools there is no block; with ask_user alone only the asking rule', async () => {
    for (const own of [null, 'You are the assistant of Example BV.']) {
        customPrompt = own;
        const none = await base(toolsOf({}));
        assert.doesNotMatch(none, /## Cards, charts and forms|## Asking the user|ask_user|show_ui/);
        const askOnly = await base(toolsOf({ ask: true }));
        assert.ok(askOnly.endsWith(ASK_ONLY_GUIDANCE));
        assert.doesNotMatch(askOnly, /## Cards, charts and forms/);
    }
});

test('the same tools give the same bytes, so the cached prefix holds', async () => {
    customPrompt = null;
    assert.equal(await base(toolsOf({ ask: true, a2ui: true })), await base(toolsOf({ ask: true, a2ui: true })));
});

test('the web page builder rules still follow the tools', async () => {
    customPrompt = null;
    const withBuilder = await base([...toolsOf({}), { function: { name: 'create_webpage' } }]);
    const without = await base(toolsOf({}));
    assert.notEqual(withBuilder, without);
});

test('with CHAT_END_TURN_AFTER_CARD=0 a model round follows a card again, and the prompt does not say the card ends the turn', async () => {
    customPrompt = null;
    process.env.CHAT_END_TURN_AFTER_CARD = '0';
    try {
        const prompt = await base(toolsOf({ ask: true, a2ui: true }));
        assert.ok(prompt.endsWith(SURFACE_GUIDANCE));
        assert.doesNotMatch(prompt, /ends your turn/);
    } finally {
        delete process.env.CHAT_END_TURN_AFTER_CARD;
    }
});
