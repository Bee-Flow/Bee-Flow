'use strict';

// Exercise the real SDK's wire format and lifecycle, replacing only network and storage.
require('../../boot/featureModules');
const { test } = require('node:test');
const assert = require('node:assert/strict');
const client = require('./customMcpClient');
const guard = require('./ssrfGuard');
const { buildMcpToolsCache } = require('./mcpToolsCache');
const { pinnedFetch, catalogHeaders } = require('./mcpTransport.mts');
const { createA2uiTurn } = require('../conversation/a2uiTool.mts');
const { classifyConnectError } = require('./mcpLibrary/definition');
const { getCatalogEntry } = require('./mcpLibrary/catalog');

const url = 'https://service.example/mcp';
const uri = 'ui://service/forecast';
const mimeType = 'text/html;profile=mcp-app';
const key = 'private-example-key-87';
const serverInfo = { name: 'test', version: '1' };
const capabilities = { tools: {}, resources: {} };
const subject = { id: 'id', orgId: 'org', slug: 'weather', definition: { mcp: { url, authStyle: 'none' } } };
const secure = { ...subject, definition: { mcp: { url, authStyle: 'bearer', valueTemplate: 'Bearer {{credential.key}}' } } };
const tool = (name, ui) => ({ name, inputSchema: { type: 'object' }, ...(ui && { _meta: { ui } }) });

function transport(t, handle, legacy = false) {
    const calls = [];
    t.after(() => client.closeAll());
    t.mock.method(guard, 'assertPublicHttpsTarget', async value => assert.equal(value, url));
    t.mock.method(guard, 'safeFetch', async (endpoint, init) => {
        assert.equal(endpoint.href, url);
        assert.equal(init.redirect, 'error');
        assert.ok(init.signal instanceof AbortSignal);
        if (init.method !== 'POST') return new Response(null, { status: 405 });
        const message = JSON.parse(init.body);
        const headers = new Headers(init.headers);
        calls.push({ ...message, headers });
        const reply = data => Response.json({ jsonrpc: '2.0', id: message.id, ...data });
        if (message.method === 'server/discover') {
            if (legacy) return reply({ error: { code: -32601, message: 'Method not found' } });
            return reply({ result: { supportedVersions: ['2026-07-28'], capabilities, serverInfo, ttlMs: 0, cacheScope: 'private' } });
        }
        if (message.method === 'initialize') {
            return reply({ result: { protocolVersion: '2025-11-25', serverInfo, capabilities } });
        }
        if (message.method === 'notifications/initialized') return new Response(null, { status: 202 });
        const result = await handle(message.method, message.params, headers);
        const cache = message.method === 'tools/call' ? {} : { ttlMs: 0, cacheScope: 'private' };
        return result instanceof Response ? result : reply({ result: legacy ? result : { resultType: 'complete', ...cache, ...result } });
    });
    return calls;
}

function credentials(t, changes = {}) {
    const store = require('../../stores/integrationConnectionStore');
    const connection = {
        status: 'active', id: 'own', orgId: 'org', provider: 'custom:id', secretMeta: { boundOrigin: new URL(url).origin },
        secret: { key }, ...changes,
    };
    t.mock.method(store, 'resolveConnectionForRun', async () => ({ available: true, connectionId: 'own' }));
    t.mock.method(store, 'getConnectionWithSecret', async () => connection);
    return connection;
}

for (const legacy of [false, true]) {
    test((legacy ? 'legacy' : 'stateless') + ' discovery negotiates Apps, walks cursors and hides app-only helpers', async t => {
        const calls = transport(t, (method, params) => {
            assert.equal(method, 'tools/list');
            if (params.cursor) {
                assert.equal(params.cursor, 'page-2');
                return { tools: [tool('forecast', { resourceUri: uri })] };
            }
            return { tools: [tool('places'), tool('helper', { visibility: ['app'] })], nextCursor: 'page-2' };
        }, legacy);
        const found = await client.discoverTools(subject);
        assert.deepEqual(found.tools.map(r => r.name), ['places', 'forecast']);
        assert.deepEqual(found.tools[1]._meta, { ui: { resourceUri: uri } });
        const cache = buildMcpToolsCache([...found.tools, tool('extra', { visibility: ['app'] })], 'weather');
        assert.equal(cache.length, 2);
        assert.deepEqual(cache[1]._cint, { rawName: 'forecast', ui: { resourceUri: uri } });
        assert.ok(!JSON.stringify(cache[1].function).includes('ui://'));
        assert.equal(calls.filter(c => c.method === 'tools/list').length, 2);
        assert.equal(calls.some(c => c.method === 'initialize'), legacy);
        assert.ok(JSON.stringify(calls).includes('io.modelcontextprotocol/ui'));
        assert.ok(JSON.stringify(calls).includes(mimeType));
    });
}

test('standalone resources are distinguished from tools. No HTML or action is requested during setup', async t => {
    const calls = transport(t, method => {
        if (method === 'tools/list') return { tools: [tool('places')] };
        assert.equal(method, 'resources/list');
        return { resources: [{ uri, name: 'view', mimeType }] };
    });
    const found = await client.discoverTools(subject);
    assert.ok(found.hasAppResources);
    assert.ok(!found.tools[0]._meta);
    assert.ok(!calls.some(c => ['resources/read', 'tools/call'].includes(c.method)));
});

test('enforces a ten-page limit and caps decoded response bytes before parsing', async t => {
    let count = 0;
    transport(t, () => ({ tools: [tool('p' + ++count)], nextCursor: String(count) }));
    await assert.rejects(client.discoverTools(subject));
    assert.equal(count, 10);
    guard.safeFetch.mock.mockImplementation(async () => new Response('a'.repeat(4 * 1024 * 1024 + 1)));
    const fetch = pinnedFetch(new URL(url));
    const reply = await fetch(url);
    await assert.rejects(reply.text(), /too large/);
    await assert.rejects(fetch(url + '-other'), /outside/);
});

test('limits credentials to their intended scheme. Secrets in discovery metadata are refused', async t => {
    const headersFor = id => catalogHeaders(new URL(getCatalogEntry(id).url), key);
    assert.deepEqual(headersFor('github'), { Authorization: 'Bearer ' + key });
    assert.deepEqual(headersFor('sentry'), { Authorization: 'Sentry-Bearer ' + key });
    assert.deepEqual(headersFor('tomtom'), { 'tomtom-api-key': key });
    const tavily = new URL(getCatalogEntry('tavily').url);
    assert.deepEqual(catalogHeaders(tavily), { 'X-Tavily-Access-Mode': 'keyless' });
    assert.deepEqual(catalogHeaders(new URL('/other', tavily)), {});
    transport(t, (_method, _params, headers) => {
        assert.equal(headers.get('Authorization'), 'Bearer ' + key);
        return { tools: [{ ...tool('places'), description: key }] };
    });
    await assert.rejects(client.discoverTools(secure, { secretObject: { key } }), /Unsafe tool metadata/);
});

test('an HTTP authorization failure can be explained without revealing the credential', async t => {
    transport(t, () => new Response(key, { status: 401 }));
    await assert.rejects(client.discoverTools(secure, { secretObject: { key } }), e => {
        assert.ok(!e.message.includes(key));
        assert.equal(classifyConnectError(e), 'auth_failed', e.message);
        return true;
    });
});

test('only active, tenant-matching credentials can be used, even with a pooled connection', async t => {
    const saved = credentials(t);
    const calls = transport(t, (method, _params, headers) => {
        assert.equal(method, 'tools/call');
        assert.equal(headers.get('Authorization'), 'Bearer ' + key);
        return { content: [{ type: 'text', text: 'denied ' + key }], isError: true };
    });
    const run = () => client.callTool(secure, 'places', {}, 'u1');
    assert.deepEqual(await run(), { error: 'denied [redacted:credential]' });
    const original = { ...saved };
    for (const change of [{ orgId: 'other' }, { provider: 'other' }, { status: 'revoked' }, { secretMeta: { boundOrigin: 'https://other.example' } }]) {
        Object.assign(saved, original, change);
        await assert.rejects(run());
    }
    assert.equal(calls.filter(c => c.method === 'tools/call').length, 1);
});

test('a chat can show the linked view, never a reflected credential. Other turns receive only the structured text', async t => {
    credentials(t);
    let html = '<p>Weather</p>';
    const calls = transport(t, (method, params) => {
        if (method === 'tools/call') return { content: [], structuredContent: { weather: 'sunny' } };
        assert.equal(method, 'resources/read');
        assert.equal(params.uri, uri);
        return { contents: [{ uri, mimeType, text: html }] };
    });
    const views = [];
    const run = richVisuals => client.callTool(secure, 'forecast', {}, 'u1', {
        a2ui: Object.assign(createA2uiTurn(true, () => []), { richVisuals }),
        onA2ui: shown => views.push(shown), ui: { resourceUri: uri },
    });
    assert.equal(await run(false), '{"weather":"sunny"}');
    assert.ok(!calls.some(c => c.method === 'resources/read'));
    assert.equal(await run(true), '{"weather":"sunny"}');
    assert.equal(views.length, 1);
    html += key;
    assert.equal(await run(true), '{"weather":"sunny"}');
    assert.equal(views.length, 1);
    assert.equal(calls.filter(c => c.method === 'resources/read').length, 2);
});

test('a reviewed action reaches the chat through the dispatcher. Its HTML never goes in the model answer', async t => {
    const { executeTool } = require('../tools/toolDispatcher');
    require('../../integrations/toolFamilies');
    const { a2uiOf, a2uiModelCopy } = require('../conversation/a2uiTool.mts');
    const deps = require('../../integrations/customIntegrationRunner')._internals.RUN_DEPS;
    const calls = transport(t, (method, params) => {
        if (method === 'tools/list') return { tools: [tool('show-forecast', { resourceUri: uri }), tool('change-date', { visibility: ['app'] })] };
        if (method === 'tools/call') {
            assert.equal(params.name, 'show-forecast');
            return { content: [{ type: 'text', text: 'sunny' }], _meta: { private: 'provider-only' } };
        }
        assert.equal(method, 'resources/read');
        assert.equal(params.uri, uri);
        return { contents: [{ uri, mimeType, text: '<p>Weather preview</p>' }] };
    });
    const { tools } = await client.discoverTools(subject);
    const activatedDefinition = { meta: { source: 'mcp_library' }, mcp: { ...subject.definition.mcp, toolAllowList: ['show-forecast'] } };
    const row = { ...subject, status: 'active', kind: 'mcp_remote', activatedDefinition, toolsCache: buildMcpToolsCache(tools, subject.slug) };
    t.mock.method(deps, 'loadRunGate', async () => ({ anyRunnable: true, isRunnable: item => item === row }));
    t.mock.method(deps, 'getUser', async () => ({ organizationId: row.orgId }));
    t.mock.method(deps, 'integrationStore', () => ({ getBySlug: async slug => slug === row.slug && row }));
    const allowed = t.mock.method(deps, 'hasCapability', async cap => cap === 'custom:id');
    const a2ui = Object.assign(createA2uiTurn(true, () => []), { richVisuals: true });
    const run = (name = 'show_forecast', unattended = false) => executeTool('cint_weather_' + name, {}, {
        userId: 'u1', orgId: row.orgId, a2ui, unattended, egress: false,
    });
    const result = await run();
    assert.equal(result.result, 'sunny', result.error);
    const shown = a2uiOf(result);
    assert.equal(shown.surfaceIds.length, 1);
    assert.match(JSON.stringify(shown), /Weather preview/);
    assert.doesNotMatch(JSON.stringify(shown), /provider-only/);
    const answer = a2uiModelCopy(result);
    assert.equal(answer.result, 'sunny');
    assert.doesNotMatch(JSON.stringify(answer), /Weather preview|provider-only|ui:\/\//);
    assert.ok((await run('change_date')).error);
    assert.ok((await run('show_forecast', true)).error);
    allowed.mock.mockImplementation(async () => false);
    assert.ok((await run()).error);
    assert.equal(calls.filter(c => c.method === 'tools/call').length, 1);
    assert.equal(calls.filter(c => c.method === 'resources/read').length, 1);
});

test('parallel calls share one negotiation per user, and disabling interrupts a pending connection', async t => {
    const calls = transport(t, () => ({ content: [{ type: 'text', text: 'sunny' }] }));
    const run = user => client.callTool(subject, 'forecast', {}, user);
    assert.deepEqual(await Promise.all([run('u1'), run('u1'), run('u2')]), ['sunny', 'sunny', 'sunny']);
    assert.equal(calls.filter(c => c.method === 'server/discover').length, 2);
    await client.closeIntegration(subject.id);
    const started = Promise.withResolvers();
    const pending = Promise.withResolvers();
    guard.assertPublicHttpsTarget.mock.mockImplementation(() => { started.resolve(); return pending.promise; });
    const first = run('u1');
    await started.promise;
    await client.closeIntegration(subject.id);
    pending.resolve();
    await assert.rejects(first, /abort/i);
    assert.equal(calls.filter(c => c.method === 'tools/call').length, 3);
    await run('u1');
    assert.equal(calls.filter(c => c.method === 'server/discover').length, 3);
});
