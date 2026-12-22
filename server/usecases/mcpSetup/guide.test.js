'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { guide, readAdvice } = require('./guide.mts');
const { research, officialSource } = require('./documentation.mts');
const { getCatalogEntry } = require('../../core/customIntegrations/mcpLibrary/catalog');
const { unavailableShieldPolicy } = require('../../core/privacy/shieldAvailability');
const { looksSensitive } = require('../../shared/mcp/guide.mts');

const entry = getCatalogEntry('github');
const who = { userId: 'private-person', orgId: 'private-organisation', member: false, session: { user: { displayName: 'Private name' } } };
const input = { topic: 'key', locale: 'nl', question: 'Welke rechten heb ik nodig?' };
const answer = { steps: ['Kies alleen leesrechten voor de gewenste projecten.'], suggestions: [] };

function setup(overrides = {}) {
    const calls = { model: [], search: [], chat: [], usage: [] };
    const deps = {
        model: async opts => { calls.model.push(opts); return 'tier-resolved'; },
        protect: async (_who, question) => question,
        search: async (...args) => { calls.search.push(args); return { web: 'none', sources: [], snippets: [] }; },
        chat: async (...args) => { calls.chat.push(args); return { structured: answer, usage: { tokens: 4 } }; },
        usage: row => calls.usage.push(row),
        ...overrides,
    };
    return { calls, deps };
}

test('personalised advice uses the right organisation and a closed response schema, never an install or an automatic search', async () => {
    const { calls, deps } = setup({ protect: async () => 'masked question' });
    const reply = await guide({ ...who, entry }, { ...input, credential: 'PRIVATE-KEY', url: 'https://private.example', tools: ['DROP'] }, deps);
    assert.deepEqual(reply, { ...answer, kind: 'ai', web: 'off', sources: [] });
    assert.deepEqual(calls.model, [{ userId: who.userId, userOrgId: who.orgId }]);
    const [model, messages, schema, options] = calls.chat[0];
    assert.equal(model, 'tier-resolved');
    assert.equal(schema.function.parameters.additionalProperties, false);
    assert.equal(schema.function.name, 'explain_connection');
    assert.equal(options.temperature, 0);
    assert.equal(options.logResponseContent, false);
    assert.ok(options.signal instanceof AbortSignal);
    const sent = JSON.stringify(messages);
    for (const hidden of ['PRIVATE-KEY', 'private.example', 'DROP', who.userId, who.orgId, 'Private name', input.question]) assert.ok(!sent.includes(hidden));
    const facts = JSON.parse(messages[1].content);
    assert.equal(facts.question, 'masked question');
    assert.equal(facts.service.keyHelp, entry.auth.credential.help);
    assert.equal(facts.language, 'nl');
    assert.deepEqual(calls.search, []);
    assert.equal(calls.usage[0].source, 'mcp_setup');
    assert.equal(calls.usage[0].orgId, who.orgId);
});

test('rejects suspected keys, account details and private URLs before search or model selection', async () => {
    const { deps, calls } = setup();
    for (const question of ['sk-test_abc123', 'github_pat_1234567', 'https://my.server/path', 'test@example.org', 'mijn wachtwoord is geheim', 'Bearer abracadabra', 'token is expired-abc', 'b'.repeat(36)]) {
        assert.ok(looksSensitive(question), question);
        const result = await guide({ ...who, entry }, { ...input, question, webSearch: true }, deps);
        assert.equal(result.kind, 'sensitive');
    }
    assert.ok(!looksSensitive(input.question));
    assert.ok(!looksSensitive('Mijn sleutel is verlopen. Wat kan ik doen?'));
    assert.ok(!looksSensitive('My token is invalid.'));
    assert.deepEqual(calls, { model: [], chat: [], usage: [], search: [] });
});

test('no provider, a refusal, a slow or failed check and untrusted model prose degrade safely', async () => {
    const fail = async () => { throw new Error('confidential adapter details'); };
    for (const overrides of [{ model: async () => null }, { protect: fail }, { chat: fail }, { chat: async () => ({ structured: null }) }]) {
        const { deps } = setup(overrides);
        assert.deepEqual(await guide({ ...who, entry }, input, deps), { kind: 'manual', steps: [], suggestions: [], web: 'off', sources: [] });
    }
    for (const value of ['Paste your key here', 'Plak je sleutel in de chat', 'Click https://evil.test', 'npx unreviewed', '<iframe>', 'a'.repeat(301)]) {
        assert.equal(readAdvice({ steps: [value], suggestions: [] }, []), null, value.slice(0, 40));
    }
});

test('advice can name the offered service even if its product name is a domain, but cannot supply destinations', () => {
    const draw = getCatalogEntry('drawio');
    const weather = getCatalogEntry('tomorrow');
    const advice = { steps: ['Kies draw.io. Je kunt een stroomschema tekenen.'], suggestions: ['drawio'] };
    assert.deepEqual(readAdvice(advice, [draw]), advice);
    assert.deepEqual(readAdvice({ steps: ['Open Tomorrow.io Weather.'], suggestions: [] }, [], weather)?.steps, ['Open Tomorrow.io Weather.']);
    for (const text of ['Try draw.io/path', 'Try draw.io?x', 'Look at draw.io.example', 'Try ftp://draw.io', 'Open unknown.ai', 'Open Tomorrow.io']) {
        assert.equal(readAdvice({ ...advice, steps: [text] }, [draw]), null, text);
    }
});

test('recommendations are unique, limited to allowed catalogue ids and unavailable in a member prompt', async () => {
    const suggestions = ['unknown', 'github', 'github', 'n8n'];
    const { deps } = setup({ chat: async () => ({ structured: { ...answer, suggestions } }) });
    const reply = await guide({ ...who, choices: [entry] }, { ...input, topic: 'choose' }, deps);
    assert.deepEqual(reply.suggestions, ['github']);
    const member = await guide({ ...who, member: true, entry, choices: [entry] }, input, deps);
    assert.deepEqual(member.suggestions, []);
    assert.equal(member.kind, 'manual');
    assert.equal(readAdvice({ ...answer, suggestions: ['n8n'] }, [entry]), null);
});

test('live lookup is opt-in and only runs for a known service. Adapter failures do not hide the rest of the advice', async () => {
    const { deps, calls } = setup();
    const online = { ...input, webSearch: true };
    const custom = await guide({ ...who }, online, deps);
    assert.equal(custom.web, 'off');
    assert.equal(calls.search.length, 0);
    const reply = await guide({ ...who, entry }, online, deps);
    assert.equal(reply.web, 'none');
    assert.equal(calls.search.length, 1);
    const failed = await guide({ ...who, entry }, online, { ...deps, search: async () => { throw Error('private'); } });
    assert.equal(failed.web, 'unavailable');
    assert.equal(failed.kind, 'ai');
    assert.deepEqual(failed.sources, []);
});

test('only HTTPS documentation in the trusted provider path or repository is eligible', () => {
    const page = new URL(entry.docsUrl);
    const docs = entry.docsUrl + '/blob/main/docs/server-configuration.md';
    assert.equal(officialSource(docs + '#section', page), docs);
    for (const invalid of ['http://github.com/github/github-mcp-server', 'https://github.com.evil.example/', 'https://a@github.com/github/github-mcp-server',
        'https://github.com/other/example', entry.docsUrl + '/issues/456', entry.docsUrl + '/pull/1', docs + '?x=y',
        docs + '/%2fother', 'javascript:alert(1)', 'https://github.com:9000/github/github-mcp-server', 'invalid']) {
        assert.equal(officialSource(invalid, page), null, invalid);
    }
    const vendor = new URL('https://docs.example.com/mcp');
    assert.equal(officialSource('https://docs.example.com/mcp/key', vendor), 'https://docs.example.com/mcp/key');
    assert.equal(officialSource('https://docs.example.com/mcp-other', vendor), null);
});

test('web lookup respects entitlements and the tool gate. The outbound query has no question, secrets, location or user data', async () => {
    let count = 0;
    let sent;
    const searchDeps = {
        resolve: async params => { assert.equal(params.isAdmin, false); return { offered: true }; },
        gate: async () => ({ forModel: text => text.replace('private', 'masked') }),
        run: async (name, args, context) => {
            count++;
            sent = { name, args, source: context.source };
            context.onResults({ sources: [
                { url: 'https://elsewhere.test/', title: 'Bogus', snippet: 'Disallowed' },
                { url: entry.docsUrl, title: 'MCP server', snippet: 'private' },
                { url: entry.docsUrl, title: 'Duplicate', snippet: 'Duplicate' },
            ] });
            return { modelText: 'Unfiltered results must not go into model context' };
        },
    };
    const result = await research(who, entry, 'key', 'chosen', searchDeps);
    assert.deepEqual(sent, { name: 'agent_search', args: { query: 'site:github.com/github/github-mcp-server GitHub MCP authentication API key permissions', mode: 'web_fast' }, source: 'mcp_setup' });
    assert.deepEqual(result, { web: 'used', sources: [{ url: entry.docsUrl, title: 'MCP server' }], snippets: ['masked'] });
    const denied = await research(who, entry, 'key', 'chosen', { ...searchDeps, resolve: async () => ({ offered: false, reason: 'not_permitted' }) });
    assert.equal(denied.web, 'blocked');
    const unavailable = await research(who, entry, 'key', 'chosen', { ...searchDeps, gate: async () => { throw new Error('guard error'); } });
    assert.equal(unavailable.web, 'unavailable');
    assert.equal(count, 1);
});

test('a policy outage after retrieving external documentation removes all fragments and sources', async () => {
    const result = await research(who, entry, 'key', 'chosen', {
        resolve: async () => ({ offered: true }),
        gate: async () => ({ forModel: async () => { throw unavailableShieldPolicy(); } }),
        run: async (_name, _args, context) => {
            context.onResults({ sources: [{ url: entry.docsUrl, title: 'MCP server', snippet: 'External evidence' }] });
            return { modelText: 'External evidence' };
        },
    });
    assert.deepEqual(result, { web: 'unavailable', sources: [], snippets: [] });
});
