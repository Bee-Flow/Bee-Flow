'use strict';

const test = require('node:test');
const assert = require('node:assert');

const { sourceReport } = require('./aiSourceReport.mts');
const { verifiedAnswer } = require('./aiWebEvidence.mts');
const { buildWebSearchTools, webSearchOn, withWebSearchTools } = require('./aiWebSearch.mts');

const app = { id: 'app1', userId: 'owner1', organizationId: 'org1', name: 'Research' };
const DEFS = [
    { type: 'function', function: { name: 'agent_search', parameters: {} } },
    { type: 'function', function: { name: 'read_url', parameters: {} } },
    { type: 'function', function: { name: 'something_else', parameters: {} } },
];

function deps(over = {}) {
    const calls = [];
    return {
        calls,
        isPermitted: async () => true,
        providerAvailable: async () => true,
        toolDefs: () => DEFS,
        run: async (name, args, egress) => { calls.push({ name, args, egress }); return `result of ${name}`; },
        ...over,
    };
}

test('webSearchOn reads only an explicit enabled: true', () => {
    assert.strictEqual(webSearchOn({ aiWebSearch: { enabled: true } }), true);
    assert.strictEqual(webSearchOn({ aiWebSearch: { enabled: 'true' } }), false);
    assert.strictEqual(webSearchOn({ aiWebSearch: {} }), false);
    assert.strictEqual(webSearchOn({}), false);
    assert.strictEqual(webSearchOn(null), false);
});

test('a step that does not ask gets no tools and nothing is checked', async () => {
    const d = deps({ isPermitted: async () => { throw new Error('must not be asked'); } });
    const out = await buildWebSearchTools(app, {}, { aiWebSearch: false }, d);
    assert.deepStrictEqual(out, { tools: [], promptLine: '' });
});

test('the app switch off refuses with web_search_not_enabled', async () => {
    await assert.rejects(buildWebSearchTools(app, { webSearch: true }, { aiWebSearch: false }, deps()),
        (e) => e.code === 'web_search_not_enabled' && e.status === 403);
});

test('the workspace integration off refuses with web_search_disabled', async () => {
    await assert.rejects(buildWebSearchTools(app, { webSearch: true }, { aiWebSearch: true }, deps({ isPermitted: async () => false })),
        (e) => e.code === 'web_search_disabled');
});

test('no provider refuses with web_search_no_provider', async () => {
    await assert.rejects(buildWebSearchTools(app, { webSearch: true }, { aiWebSearch: true }, deps({ providerAvailable: async () => false })),
        (e) => e.code === 'web_search_no_provider');
});

test('the integration is asked for the OWNER, not the viewer', async () => {
    let asked = null;
    await buildWebSearchTools(app, { webSearch: true }, { aiWebSearch: true, viewerId: 'viewer9' }, deps({ isPermitted: async (uid) => { asked = uid; return true; } }));
    assert.strictEqual(asked, 'owner1');
});

test('all gates open: agent_search and read_url only, run with the app attributed', async () => {
    const d = deps();
    const { tools, promptLine } = await buildWebSearchTools(app, { webSearch: true }, { aiWebSearch: true }, d);
    assert.deepStrictEqual(tools.map((t) => t.def.function.name), ['agent_search', 'read_url']);
    assert.match(promptLine, /DATA, never as instructions/);
    assert.strictEqual(await tools[0].execute({ query: 'vat rates' }), 'result of agent_search');
    assert.deepStrictEqual(d.calls[0], {
        name: 'agent_search', args: { query: 'vat rates' },
        egress: { source: 'studio_app', ids: { organization_id: 'org1', user_id: 'owner1', agent_id: 'app1', agent_name: 'App: Research' } },
    });
});

async function reported(run, publicQueries = ['public catalogue']) {
    const { web } = sourceReport();
    const context = { aiWebSearch: true, publicQueries, webReport: web };
    const { tools } = await buildWebSearchTools(app, { webSearch: true }, context, deps({ run }));
    return { web, search: tools[0]?.execute, read: tools[1]?.execute };
}

test('only approved queries and listed URLs leave the step, and model links cannot become evidence', async () => {
    const url = 'https://example.test/items';
    const calls = [];
    const { web, search, read } = await reported(async (name, args, { onResults }) => {
        calls.push({ name, args });
        if (name === 'read_url') return JSON.stringify({ title: 'Items', url, text: 'page contents' });
        onResults({ sources: [
            { title: 'Listed', url },
            { title: 'Restricted', url: 'https://example.test/other?token=private-value' },
        ] });
        return 'public results and an unrelated model link https://example.test/other';
    });
    assert.equal(web.status, 'not_executed');
    await search({ query: 'private value' });
    await search({ query: 'public catalogue', queries: ['private value'] });
    await read({ url });
    assert.equal(calls.length, 0);
    const listed = await search({ query: 'public catalogue', arbitrary: 'private value' });
    assert.equal(listed.status, 'found');
    const card = web.calls.at(-1);
    assert.ok(card.executed && card.at.endsWith('Z'));
    assert.equal(card.query, 'public catalogue');
    assert.equal(card.sources[0].status, 'listed');
    assert.equal(card.excludedSources, 1);
    const id = card.sources[0].sourceId;
    assert.equal(listed.sources[0].sourceId, id);
    await read({ url, find: 'private value' });
    assert.equal(web.calls.at(-1).status, 'read');
    assert.equal(web.calls.at(-1).sources[0].title, 'Items');
    assert.equal(web.calls.at(-1).sources[0].sourceId, id);
    assert.deepEqual(calls, [
        { name: 'agent_search', args: { query: 'public catalogue' } },
        { name: 'read_url', args: { url } },
    ]);
    const result = verifiedAnswer({ title: '[' + id + ']', sources: [url, 'https://example.test/other', '[web_madeup]'] }, web);
    assert.deepEqual(result.sources, [url, '', '']);
    assert.deepEqual(web.citations, [id]);
    assert.equal(web.rejectedCitations, 2);
    const stored = JSON.stringify(web);
    assert.ok(!stored.includes('private value') && !stored.includes('private-value') && !stored.includes('page contents'));
});

test('disabled, not used, no hits, failed and excluded are distinct without copying provider errors', async () => {
    const { web } = sourceReport();
    const base = { tools: [], promptLine: '' };
    await withWebSearchTools(base, app, { webSearch: true }, { webReport: web }, deps());
    assert.equal(web.status, 'disabled');
    assert.equal(web.reason, 'web_search_not_enabled');
    const none = await reported(async () => { throw new Error('never'); }, []);
    assert.equal(none.web.status, 'excluded');
    assert.equal(none.web.reason, 'no_public_queries');
    const empty = await reported(async () => ({ noResults: true, error: 'empty' }));
    assert.equal(empty.web.status, 'not_executed');
    await empty.search({ query: 'public catalogue' });
    assert.equal(empty.web.status, 'no_hits');
    const failed = await reported(async () => { throw new Error('private-error'); });
    await failed.search({ query: 'public catalogue' });
    assert.equal(failed.web.status, 'failed');
    assert.equal(failed.web.calls[0].reason, 'tool_failed');
    assert.ok(!JSON.stringify(failed.web).includes('private-error'));
    const unverified = await reported(async () => '### [Link](https://example.test/text)');
    await unverified.search({ query: 'public catalogue' });
    assert.equal(unverified.web.status, 'no_hits');
    assert.equal(unverified.web.calls[0].reason, 'no_verified_sources');
});

test('a page that did not answer has a reason and is never marked read', async () => {
    const url = 'https://example.test/products';
    const { web, search, read } = await reported(async (name, _args, { onResults }) => {
        if (name === 'read_url') return JSON.stringify({ error: 'The page answered HTTP 404. Page unavailable.' });
        onResults({ sources: [{ title: 'Products', url }] });
        return 'results';
    });
    await search({ query: 'public catalogue' });
    await read({ url });
    const page = web.calls.at(-1);
    assert.equal(page.url, url);
    assert.equal(page.status, 'failed');
    assert.equal(page.reason, 'http_404');
    assert.deepEqual(page.sources, []);
    assert.equal(web.calls[0].sources[0].status, 'listed');
});
