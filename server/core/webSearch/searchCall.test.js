'use strict';

/**
 * What one agent_search call asks (core/webSearch/searchCall.mts) and the brake on
 * search rounds within a turn (core/webSearch/searchBrake.mts).
 *
 * Run: cd server && node --test core/webSearch/searchCall.test.js
 */

const { test, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const { searchQueries, searchQueryText, defaultResults, defaultPages, defaultPageChars, CITATION_NOTE } = require('./searchCall.mts');
const { brakeSearchRound, lookupAnswered, ANSWER_NOW_NOTE } = require('./searchBrake.mts');

const ENV = ['WEB_SEARCH_MAX_QUERIES', 'WEB_SEARCH_DEFAULT_RESULTS', 'WEB_SEARCH_DEFAULT_PAGES', 'WEB_SEARCH_DEFAULT_PAGE_CHARS', 'WEB_SEARCH_ROUNDS_BEFORE_NUDGE'];
afterEach(() => { for (const name of ENV) delete process.env[name]; });

test('the queries of a call: the query and the further ones, or either alone; trimmed, each once, at most four', () => {
    assert.deepEqual(searchQueries({ query: ' weer Amsterdam ' }), ['weer Amsterdam']);
    assert.deepEqual(searchQueries({ queries: ['a', ' b ', 'A', '', 7, null] }), ['a', 'b']);
    assert.deepEqual(searchQueries({ query: 'a', queries: ['b', 'A', 'c'] }), ['a', 'b', 'c'], 'the query first, then the further ones');
    assert.deepEqual(searchQueries({ queries: 'alleen deze' }), ['alleen deze']);
    assert.deepEqual(searchQueries({ queries: '["a","b"]' }), ['a', 'b'], 'a list written as JSON text is still a list');
    assert.deepEqual(searchQueries({ queries: ['1', '2', '3', '4', '5', '6'] }), ['1', '2', '3', '4']);
    assert.deepEqual(searchQueries({}), []);
    assert.deepEqual(searchQueries(null), []);
    assert.equal(searchQueryText({ queries: ['a', 'b'] }), 'a\nb');
});

test('WEB_SEARCH_MAX_QUERIES sets how many queries a call may carry; 0 is no limit', () => {
    const six = { queries: ['1', '2', '3', '4', '5', '6'] };
    process.env.WEB_SEARCH_MAX_QUERIES = '2';
    assert.deepEqual(searchQueries(six), ['1', '2']);
    // What a guard checks is every query the call names, also the ones past the cap: never less than what is sent.
    assert.equal(searchQueryText(six), '1\n2\n3\n4\n5\n6');
    process.env.WEB_SEARCH_MAX_QUERIES = '0';
    assert.equal(searchQueries(six).length, 6);
});

test('the depth of a search without stored defaults: 8 results, 4 pages, 3000 characters; each an env setting', () => {
    assert.deepEqual([defaultResults(), defaultPages(), defaultPageChars()], [8, 4, 3000]);
    process.env.WEB_SEARCH_DEFAULT_RESULTS = '5';
    process.env.WEB_SEARCH_DEFAULT_PAGES = '0';
    process.env.WEB_SEARCH_DEFAULT_PAGE_CHARS = '1200';
    assert.deepEqual([defaultResults(), defaultPages(), defaultPageChars()], [5, 0, 1200]);
});

test('the closing line of a result: the link after the claim with the site name, no list of sources at the end', () => {
    assert.match(CITATION_NOTE, /^Only cite URLs listed above\. Never invent URLs\./);
    assert.match(CITATION_NOTE, /directly after the claim it supports, as a markdown link whose text is the site name/);
    assert.match(CITATION_NOTE, /\(\[Rijksoverheid\]\(https:\/\/…\)\)/);
    assert.match(CITATION_NOTE, /or use the links of a card when you show the results as one/);
    assert.match(CITATION_NOTE, /Do not end the answer with a list of sources: the sources are shown under the answer\./);
});

/** One round of tool results through the brake; the results that got the note. */
function round(turn, names) {
    const results = names.map((name) => ({ name, text: 'result' }));
    brakeSearchRound(turn, results, (r) => r.name, (r, note) => { r.text += note; });
    return results.filter((r) => r.text !== 'result');
}

test('a round whose searches were all refused or failed does not count, and gets no note', () => {
    const turn = { webSearchRounds: 2 };
    const results = [{ name: 'agent_search', text: 'refused', failed: true }, { name: 'agent_search', text: 'refused', failed: true }];
    brakeSearchRound(turn, results, (r) => r.name, (r, note) => { r.text += note; }, (r) => !r.failed);
    assert.equal(turn.webSearchRounds, 2);
    assert.deepEqual(results.map((r) => r.text), ['refused', 'refused']);
    const mixed = [{ name: 'agent_search', text: 'refused', failed: true }, { name: 'agent_search', text: 'found' }];
    brakeSearchRound(turn, mixed, (r) => r.name, (r, note) => { r.text += note; }, (r) => !r.failed);
    assert.equal(turn.webSearchRounds, 3);
    assert.equal(mixed[0].text, 'refused', 'the note goes under the search that answered only');
    assert.ok(mixed[1].text.endsWith(ANSWER_NOW_NOTE));
});

test('from the third round of a turn that looks something up on the web, every search and page result of the round carries the note', () => {
    const turn = {};
    assert.equal(round(turn, ['agent_search', 'agent_search']).length, 0, 'two searches in one round are one round');
    assert.equal(round(turn, ['show_ui', 'browse_web']).length, 0, 'a round without a search or a page read does not count');
    assert.equal(turn.webSearchRounds, 1);
    assert.equal(round(turn, ['read_url', 'read_url']).length, 0, 'a round that read pages counts, once');
    assert.equal(turn.webSearchRounds, 2);
    const third = round(turn, ['agent_search', 'show_ui', 'read_url']);
    assert.deepEqual(third.map((r) => r.name), ['agent_search', 'read_url']);
    assert.equal(third[0].text, `result\n\n${ANSWER_NOW_NOTE}`);
    assert.deepEqual(round(turn, ['read_url']).map((r) => r.name), ['read_url'], 'a round that only reads gets the note too');
    assert.match(ANSWER_NOW_NOTE, /^> You have now looked things up on the web in several rounds of this turn\. Answer now from what you have; search or read again only if something essential/);
    assert.equal(round({}, ['agent_search']).length, 0, 'the count is the turn\'s own');
});

test('a search or a page read answered unless its result is an error, as an object or as the JSON text read_url writes', () => {
    assert.deepEqual(['# Results', '{"url":"https://example.org","text":"…"}', { results: [] }].map(lookupAnswered), [true, true, true]);
    assert.deepEqual([{ error: 'Search failed: down' }, '{"error":"The page did not respond within 12 seconds."}', ' {"error":"x"}', null, undefined].map(lookupAnswered), [false, false, false, false, false]);
    // A page that timed out gives the model nothing to answer from: the round does not count.
    const turn = { webSearchRounds: 2 };
    const results = [{ name: 'read_url', text: '{"error":"The page did not respond within 12 seconds."}' }];
    brakeSearchRound(turn, results, (r) => r.name, (r, note) => { r.text += note; }, (r) => lookupAnswered(r.text));
    assert.equal(turn.webSearchRounds, 2);
    assert.doesNotMatch(results[0].text, /Answer now/);
});

test('WEB_SEARCH_ROUNDS_BEFORE_NUDGE moves the brake; 0 switches it off', () => {
    process.env.WEB_SEARCH_ROUNDS_BEFORE_NUDGE = '1';
    const turn = {};
    assert.equal(round(turn, ['agent_search']).length, 0);
    assert.equal(round(turn, ['agent_search']).length, 1);
    process.env.WEB_SEARCH_ROUNDS_BEFORE_NUDGE = '0';
    const free = {};
    for (let i = 0; i < 6; i += 1) assert.equal(round(free, ['agent_search']).length, 0);
});

test('the tool\'s words about several queries: with one query per call it does not name "queries"', () => {
    const { queryRule } = require('./searchCall.mts');
    assert.deepEqual([queryRule().single, queryRule().more], [false, 'up to 3 more']);
    assert.match(queryRule().rule, /^ONE CALL PER QUESTION: .*\(up to 3 more\) in "queries"/);
    process.env.WEB_SEARCH_MAX_QUERIES = '1';
    try {
        assert.equal(queryRule().single, true);
        assert.doesNotMatch(queryRule().rule, /queries/);
    } finally {
        delete process.env.WEB_SEARCH_MAX_QUERIES;
    }
});
