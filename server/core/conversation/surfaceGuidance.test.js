// @ts-check
/**
 * The shared "card, form or text" rules (./surfaceGuidance.mts): which block a tool list gets, that the block only
 * names tools that exist, and that it is the same text for the same tools (it sits in the cached prefix).
 *
 * Run: cd server && node --test core/conversation/surfaceGuidance.test.js
 */
'use strict';

const { test } = require('node:test');
const assert = require('node:assert');

const { SURFACE_GUIDANCE, ASK_ONLY_GUIDANCE, surfaceGuidanceFor } = require('./surfaceGuidance.mts');
const { WIDGET_TOOL_NAMES } = require('./a2uiWidgets.mts');
const { SHOW_UI_TOOL_NAME } = require('./a2uiTool.mts');
const { ASK_FORM_TOOL_NAME } = require('./askForm.mts');

const toolNamed = (/** @type {string} */ name) => ({ type: 'function', function: { name } });
const ALL = [ASK_FORM_TOOL_NAME, SHOW_UI_TOOL_NAME, ...WIDGET_TOOL_NAMES].map(toolNamed);

test('the full block is short and carries the three rules in order', () => {
    assert.ok(SURFACE_GUIDANCE.length <= 1900, `the block is ${SURFACE_GUIDANCE.length} characters`);
    assert.ok(SURFACE_GUIDANCE.startsWith('\n\n## Cards, charts and forms\n'));
    const at = ['\n1. ', '\n2. ', '\n3. '].map((n) => SURFACE_GUIDANCE.indexOf(n));
    assert.ok(at[0] > 0 && at[0] < at[1] && at[1] < at[2], 'three numbered rules');
    assert.match(SURFACE_GUIDANCE, /ask_user, once, with everything you need/);
    assert.match(SURFACE_GUIDANCE, /An optional next step is a button on a card or one plain sentence, never ask_user/);
    assert.match(SURFACE_GUIDANCE, /Everything else is text/);
});

test('every tool the block names exists', () => {
    const known = new Set([SHOW_UI_TOOL_NAME, ASK_FORM_TOOL_NAME, ...WIDGET_TOOL_NAMES]);
    const named = SURFACE_GUIDANCE.match(/\b(?:show|ask)_[a-z_]+\b/g) || [];
    assert.ok(named.includes('show_chart') && named.includes('show_ui') && named.includes('ask_user'));
    for (const name of named) assert.ok(known.has(name), name);
});

test('a card shows only data that was given, and the sources that do not fit stay in the text', () => {
    assert.match(SURFACE_GUIDANCE, /only data from a tool result, a file or the user's message, never figures from memory/);
    assert.match(SURFACE_GUIDANCE, /sources go in the card, and those that do not fit stay as links in the text/);
    assert.match(SURFACE_GUIDANCE, /Never write the JSON or Express of an interface in your answer/);
});

test('an answer that is data is a card however short or quick the question; only a fact no card is made for is text', () => {
    assert.match(SURFACE_GUIDANCE, /however short or quick the question/);
    assert.match(SURFACE_GUIDANCE, /a weather forecast/);
    assert.match(SURFACE_GUIDANCE, /one fact no card is made for/);
    assert.doesNotMatch(SURFACE_GUIDANCE, /anything of a few lines/, 'a short answer is not text by its length alone');
});

test('one chart route per chart type', () => {
    assert.match(SURFACE_GUIDANCE, /show_chart for bar, line, area, pie and donut; a vega-lite block only for other chart types; mermaid for structure and flow, not for numbers/);
});

test('the agent\'s own presentation instructions win', () => {
    assert.match(SURFACE_GUIDANCE, /Your own instructions about how to present answers come first\.$/);
});

test('no block without the tools, the ask-only block with ask_user alone, the full block with the surface tools', () => {
    assert.equal(surfaceGuidanceFor([]), '');
    assert.equal(surfaceGuidanceFor([toolNamed('web_search'), toolNamed('kb_search')]), '');
    assert.equal(surfaceGuidanceFor(undefined), '');
    assert.equal(surfaceGuidanceFor([toolNamed(ASK_FORM_TOOL_NAME), toolNamed('web_search')]), ASK_ONLY_GUIDANCE);
    assert.ok(ASK_ONLY_GUIDANCE.startsWith('\n\n## Asking the user\n'));
    assert.doesNotMatch(ASK_ONLY_GUIDANCE, /show_|card/);
    assert.match(ASK_ONLY_GUIDANCE, /An optional next step is one plain sentence, never ask_user/);
    assert.equal(surfaceGuidanceFor(ALL), SURFACE_GUIDANCE);
});

test('surface tools without ask_user: the rules for cards, and no ask_user in them', () => {
    const block = surfaceGuidanceFor([SHOW_UI_TOOL_NAME, ...WIDGET_TOOL_NAMES].map(toolNamed));
    assert.ok(block.startsWith('\n\n## Cards, charts and forms\n'));
    assert.doesNotMatch(block, /ask_user/);
    assert.match(block, /\n1\. The answer is data/);
    assert.match(block, /\n2\. Everything else is text/);
});

test('the widget tools without show_ui (a small model): the block does not name show_ui', () => {
    const block = surfaceGuidanceFor([ASK_FORM_TOOL_NAME, ...WIDGET_TOOL_NAMES].map(toolNamed));
    assert.doesNotMatch(block, /show_ui/);
    assert.match(block, /the show_\* tool that fits, plus one or two sentences with the conclusion/);
    assert.match(block, /show_chart for bar/);
});

test('the same tools give the same bytes, whatever their order', () => {
    assert.equal(surfaceGuidanceFor(ALL), surfaceGuidanceFor([...ALL].reverse()));
    assert.equal(surfaceGuidanceFor(ALL), surfaceGuidanceFor(ALL));
});
