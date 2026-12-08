'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');

const { up, DEFAULTS_KEY, MARKER_KEY } = require('./web-search-depth-2026-12');

const DEPTH = { results: 8, pages: 4, pageChars: 3000 };

function fakeConfig(rows) {
    const table = new Map(Object.entries(rows));
    return {
        table,
        configStore: {
            getConfig: async (k) => table.get(k) ?? null,
            setConfig: async (k, v) => { table.set(k, v); return true; },
        },
    };
}

test('a stored quick mode becomes the full search, and the stored depth is raised to this version\'s', async () => {
    const quick = { max_results: 3, max_tokens_markdown: 1500, detail_level: 'basic' };
    const { table, configStore } = fakeConfig({
        [DEFAULTS_KEY]: { mode: 'web_fast', include_citations: true, web: { max_results: 5, fetch_top_n: 3, max_tokens_markdown: 2000, detail_level: 'detailed' }, web_fast: quick },
    });
    assert.deepEqual(await up({ configStore, depth: DEPTH }), { changed: true, already: false });
    assert.deepEqual(table.get(DEFAULTS_KEY), {
        mode: 'web', include_citations: true,
        web: { max_results: 8, fetch_top_n: 4, max_tokens_markdown: 3000, detail_level: 'detailed' },
        web_fast: quick,
    });
});

test('deeper stored values are kept, a basic detail level becomes detailed, citations stay off when they were', async () => {
    const { table, configStore } = fakeConfig({
        [DEFAULTS_KEY]: { mode: 'web', include_citations: false, web: { max_results: 10, fetch_top_n: 5, max_tokens_markdown: 4500, detail_level: 'basic' } },
    });
    await up({ configStore, depth: DEPTH });
    const row = table.get(DEFAULTS_KEY);
    assert.deepEqual(row.web, { max_results: 10, fetch_top_n: 5, max_tokens_markdown: 4500, detail_level: 'detailed' });
    assert.equal(row.include_citations, false);
    assert.equal((await up({ configStore, depth: DEPTH })).already, true);
});

test('a highly detailed level is kept; an old flat row is written per mode', async () => {
    const { table, configStore } = fakeConfig({ [DEFAULTS_KEY]: { mode: 'web', max_results: 9, fetch_top_n: 2, max_tokens_markdown: 2000, detail_level: 'highly_detailed' } });
    await up({ configStore, depth: DEPTH });
    assert.deepEqual(table.get(DEFAULTS_KEY).web, { max_results: 9, fetch_top_n: 4, max_tokens_markdown: 3000, detail_level: 'highly_detailed' });
});

test('once: a quick mode chosen after the migration is never touched again', async () => {
    const { table, configStore } = fakeConfig({});
    assert.deepEqual(await up({ configStore, depth: DEPTH }), { changed: false, already: false });
    assert.equal(table.has(DEFAULTS_KEY), false, 'no stored row: the defaults apply, nothing is written');
    assert.equal(table.get(MARKER_KEY), true);
    const chosen = { mode: 'web_fast', include_citations: true, web: { max_results: 5, fetch_top_n: 1, max_tokens_markdown: 1000, detail_level: 'basic' }, web_fast: { max_results: 10 } };
    table.set(DEFAULTS_KEY, chosen);
    assert.deepEqual(await up({ configStore, depth: DEPTH }), { changed: false, already: true });
    assert.deepEqual(table.get(DEFAULTS_KEY), chosen);
});

test('a lower depth set through the environment is not raised above', async () => {
    const { table, configStore } = fakeConfig({ [DEFAULTS_KEY]: { mode: 'web', web: { max_results: 5, fetch_top_n: 3, max_tokens_markdown: 2000, detail_level: 'detailed' } } });
    await up({ configStore, depth: { results: 5, pages: 1, pageChars: 1000 } });
    assert.deepEqual(table.get(DEFAULTS_KEY).web, { max_results: 5, fetch_top_n: 3, max_tokens_markdown: 2000, detail_level: 'detailed' });
});
