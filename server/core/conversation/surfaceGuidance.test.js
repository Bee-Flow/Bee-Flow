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

test('the full block is short and leaves the choice to the model: a card, unasked, whenever it helps the reader', () => {
    assert.ok(SURFACE_GUIDANCE.length <= 2950, `the block is ${SURFACE_GUIDANCE.length} characters`);
    assert.ok(SURFACE_GUIDANCE.startsWith('\n\n## Cards, charts and forms\n'));
    assert.match(SURFACE_GUIDANCE, /Use your own judgement, unasked: show a card instead of text whenever it makes the answer easier to scan, compare, act on or look at, however short the question/);
    assert.match(SURFACE_GUIDANCE, /In doubt between a card and a text list of headlines, results or products: the card/);
    assert.doesNotMatch(SURFACE_GUIDANCE, /a list in text: the card/, 'the tie-breaker is about items, not about every list');
    assert.doesNotMatch(SURFACE_GUIDANCE, /Everything else is text|in this order|\n\d\. /, 'no decision order that ends in text');
    assert.match(SURFACE_GUIDANCE, /ask_user, once, with everything you need/);
    assert.match(SURFACE_GUIDANCE, /An optional next step is a button on a card or one plain sentence, never ask_user/);
});

test('the block says what fits which card: headlines and results with their sources, the weather, one thing, figures, options, events, pictures', () => {
    const fits = {
        show_list: /news headlines and search results, each with its source \(show_list\)/,
        show_forecast: /the weather \(show_forecast\)/,
        show_record: /one person, company, product or place \(show_record\)/,
        show_stats: /key figures \(show_stats\)/,
        show_chart: /a trend or parts of a whole \(show_chart\)/,
        show_table: /rows with the same fields \(show_table\)/,
        show_comparison: /options to choose from \(show_comparison\)/,
        show_timeline: /a schedule or dated events \(show_timeline\)/,
        show_gallery: /pictures \(show_gallery\)/,
        show_calculator: /costs, a loan or a conversion to try with other figures \(show_calculator\)/,
        show_ui: /anything else with structure \(show_ui\)/,
    };
    for (const name of [SHOW_UI_TOOL_NAME, ...WIDGET_TOOL_NAMES]) assert.ok(name in fits, `${name} has an example`);
    for (const [name, example] of Object.entries(fits)) assert.match(SURFACE_GUIDANCE, example, name);
});

test('text keeps what is prose: an explanation, steps, arguments, advice, the summary of a text, a draft, code, one fact, what the user will copy', () => {
    assert.match(SURFACE_GUIDANCE, /Text is for prose: explanations, steps, arguments, advice, the summary of a text, drafts, letters, code, one fact \(a date, a yes or no, one number\), what the user will copy/);
    assert.doesNotMatch(SURFACE_GUIDANCE, /, summaries,/, 'a round-up of headlines is not "a summary" that has to be text');
    assert.doesNotMatch(SURFACE_GUIDANCE, /anything of a few lines/, 'a short answer is not text by its length alone');
});

test('around a card the text is a real overview, and news and research give the key facts per item, only from the sources', () => {
    assert.doesNotMatch(SURFACE_GUIDANCE, /Add a sentence or two with the conclusion/, 'a one-line wrap-up made news answers too thin');
    assert.match(SURFACE_GUIDANCE, /Around a card, the text is a real overview in your own words \(what stands out, how it connects, what it means for the user\), not a one-line conclusion, and does not repeat what the card shows\./);
    assert.match(SURFACE_GUIDANCE, /News and research give substance: per item its key facts \(who, what, figures, why it matters\) in two to four sentences, in the item's detail or the text, only from the sources\./);
});

test('every tool the block names exists', () => {
    const known = new Set([SHOW_UI_TOOL_NAME, ASK_FORM_TOOL_NAME, ...WIDGET_TOOL_NAMES]);
    const named = SURFACE_GUIDANCE.match(/\b(?:show|ask)_[a-z_]+\b/g) || [];
    assert.ok(named.includes('show_chart') && named.includes('show_ui') && named.includes('ask_user'));
    for (const name of named) assert.ok(known.has(name), name);
});

test('a card shows only data that was given, and the sources that do not fit stay in the text', () => {
    assert.match(SURFACE_GUIDANCE, /only data from a tool result, a file or the user's message, never figures from memory/);
    assert.match(SURFACE_GUIDANCE, /sources go in the card \(an item's url, the card's sources\), the rest as text links/);
    assert.match(SURFACE_GUIDANCE, /Never write the JSON or Express of an interface in your answer/);
});

test('one chart route per chart type, and a series of figures from the sources is a chart, unasked', () => {
    assert.match(SURFACE_GUIDANCE, /show_chart for bar, line, area, pie and donut; a vega-lite block only for other chart types; mermaid for structure and flow, not for numbers/);
    assert.match(SURFACE_GUIDANCE, /Charts: a series of figures from the sources \(prices over time, a ranking with values\) is a show_chart, unasked\./);
});

test('figures on a card are copied from the source, and a difference between sources is said', () => {
    assert.match(SURFACE_GUIDANCE, /Copy figures, prices and dates exactly from the source, never rounded or recomputed; when sources differ, show the one you cite and say so in the text\./);
});

test('places are a list card with picture, what they are known for, where and the source, at least five when there are', () => {
    assert.match(SURFACE_GUIDANCE, /Places \(restaurants, hotels, shops, sights\): show_list, per place its picture if a tool gave one, what it is known for, address or area, and the source link; at least five when the sources have them\./);
    assert.doesNotMatch(surfaceGuidanceFor(['show_forecast', 'show_chart'].map(toolNamed)), /Places/, 'no places rule without show_list');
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
    assert.match(block, /Use your own judgement, unasked/);
    assert.match(block, /Text is for prose/);
});

test('the block names only the tools that are offered', () => {
    const small = surfaceGuidanceFor([ASK_FORM_TOOL_NAME, ...WIDGET_TOOL_NAMES].map(toolNamed));
    assert.doesNotMatch(small, /show_ui/, 'a small model gets the widgets without show_ui');
    assert.match(small, /to try with other figures \(show_calculator\)\. Around a card, the text is a real overview/);
    assert.match(small, /show_chart for bar/);

    const two = surfaceGuidanceFor(['show_list', 'show_forecast'].map(toolNamed));
    assert.deepEqual([...new Set(two.match(/\bshow_[a-z_]+\b/g))].sort(), ['show_forecast', 'show_list']);
    assert.doesNotMatch(two, /Charts:/);
});

test('the same tools give the same bytes, whatever their order', () => {
    assert.equal(surfaceGuidanceFor(ALL), surfaceGuidanceFor([...ALL].reverse()));
    assert.equal(surfaceGuidanceFor(ALL), surfaceGuidanceFor(ALL));
});

test('where a card ends the turn, the block says so after the card rule; without the option it is the same block as before', () => {
    const ends = surfaceGuidanceFor(ALL, { cardEndsTurn: true });
    const rule = 'A card ends your turn: finish every other step first (searches, pages, files), write the whole text of the answer, then call the card tool or tools in the same message. They are shown under the text and nothing can follow them.';
    assert.equal(surfaceGuidanceFor(ALL), SURFACE_GUIDANCE);
    assert.equal(surfaceGuidanceFor(ALL, { cardEndsTurn: false }), SURFACE_GUIDANCE);
    assert.doesNotMatch(SURFACE_GUIDANCE, /ends your turn/);
    assert.equal(ends.split(rule).length, 2, 'once');
    assert.equal(ends.replace(`${rule}\n`, ''), SURFACE_GUIDANCE, 'one line more, nothing else changed');
    assert.ok(ends.indexOf('Around a card') < ends.indexOf(rule) && ends.indexOf(rule) < ends.indexOf('Text is for prose'));
    assert.ok(ends.length <= 3200, `the block is ${ends.length} characters`);
    // A client that draws forms but no cards has no card to end on.
    assert.equal(surfaceGuidanceFor([toolNamed(ASK_FORM_TOOL_NAME)], { cardEndsTurn: true }), ASK_ONLY_GUIDANCE);
});
