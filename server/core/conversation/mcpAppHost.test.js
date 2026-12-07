/**
 * The MCP Apps host (mcpAppHost.mts): a tool with a `ui://` View is read after the call and shown as an McpApp surface,
 * only on a turn with rich visuals; the declared network is validated; nothing breaks the tool's own answer.
 *
 * Run: cd server && node --require ./testUtils/registerFeatures.js --test core/conversation/mcpAppHost.test.js
 */

'use strict';

const { test } = require('node:test');
const assert = require('node:assert');
const host = require('./mcpAppHost.mts');
const { createA2uiTurn } = require('./a2uiTool.mts');
const { validateA2uiMessages } = require('../../shared/a2ui/index.mjs');

const CORE_HAS_MCP_APP = validateA2uiMessages([
    { version: '1.0', createSurface: { surfaceId: 'probe', catalogId: 'https://beeflow.nl/a2ui/catalogs/beeflow/v1' } },
    { version: '1.0', updateComponents: { surfaceId: 'probe', components: [{ id: 'root', component: 'McpApp', title: 't', html: '<p>x</p>', serverName: 's', resourceUri: 'ui://s/v', toolName: 't' }] } },
], { allowHtml: true }).ok;
const WAITS_FOR_CORE = CORE_HAS_MCP_APP ? false : 'waits for McpApp in shared/a2ui (the core of this round)';

const VIEW = '<!doctype html><html><body><div id="app"></div><script>/* the app */</script></body></html>';

function clientWith(contents) {
    const reads = [];
    return {
        reads,
        readResource: async (params, options) => { reads.push({ params, options }); return { contents }; },
    };
}
const turnWith = (richVisuals, enabled = true) => Object.assign(createA2uiTurn(enabled, () => []), { richVisuals });
const call = (over = {}) => ({
    callResult: { content: [{ type: 'text', text: 'Sunny, 21 °C' }, { type: 'image', data: 'AAAA', mimeType: 'image/png' }], structuredContent: { temp: 21 } },
    client: clientWith([{ uri: 'ui://weather/view', mimeType: 'text/html;profile=mcp-app', text: VIEW, _meta: { ui: { csp: { connectDomains: ['https://api.weather.example', 'http://plain.example', 'https://x.example/path'], resourceDomains: ['https://*.cdn.example', '*'] } } } }]),
    serverName: 'Weather', toolName: 'forecast', toolInput: { place: 'Hillegom' },
    ui: { resourceUri: 'ui://weather/view' },
    turn: turnWith(true),
    ...over,
});

test('the tool definition\'s _meta.ui: a ui:// address (also the older flat key), visibility kept; anything else is no View', () => {
    assert.deepStrictEqual(host.toolUiOf({ _meta: { ui: { resourceUri: 'ui://a/b', visibility: ['app', 'bogus'] } } }), { resourceUri: 'ui://a/b', visibility: ['app'] });
    assert.deepStrictEqual(host.toolUiOf({ _meta: { 'ui/resourceUri': 'ui://a/b' } }), { resourceUri: 'ui://a/b' });
    for (const uri of ['https://a/b', 'a2ui://x', 'ui://a b', `ui://${'x'.repeat(3000)}`, 7]) {
        assert.strictEqual(host.toolUiOf({ _meta: { ui: { resourceUri: uri } } }), null, String(uri).slice(0, 20));
    }
    assert.strictEqual(host.toolUiOf({ name: 'x' }), null);
});

test('declared network: only https (wss for connect) origins, a *. subdomain wildcard, no paths, no bare wildcard', () => {
    assert.deepStrictEqual(host.mcpAppCspOf({ ui: { csp: {
        connectDomains: ['https://api.example.com', 'wss://live.example.com', 'http://plain.example.com', 'https://a.example.com/p', '*', 'https://*'],
        resourceDomains: ['https://*.cdn.example.com', 'wss://x.example.com', 'https://cdn.example.com:8443'],
    } } }), {
        connectDomains: ['https://api.example.com', 'wss://live.example.com'],
        resourceDomains: ['https://*.cdn.example.com', 'https://cdn.example.com:8443'],
    });
    assert.deepStrictEqual(host.mcpAppCspOf(undefined), { connectDomains: [], resourceDomains: [] });
});

test('the View\'s result: text parts and structuredContent, never binary parts', () => {
    assert.deepStrictEqual(host.viewResultOf(call().callResult), { content: [{ type: 'text', text: 'Sunny, 21 °C' }], structuredContent: { temp: 21 } });
});

test('nothing is read or shown when the turn has no rich visuals, no surfaces, or the tool has no View', async () => {
    for (const turn of [turnWith(false), turnWith(undefined), turnWith(true, false), null]) {
        const c = call({ turn });
        assert.strictEqual(await host.mcpAppFromCall(c), null);
        assert.deepStrictEqual(c.client.reads, []);
    }
    const noView = call({ ui: null });
    assert.strictEqual(await host.mcpAppFromCall(noView), null);
    assert.deepStrictEqual(noView.client.reads, []);
});

test('a View of the wrong type, an empty one, one over the cap or a failing read shows nothing', async () => {
    assert.strictEqual(await host.mcpAppFromCall(call({ client: clientWith([{ mimeType: 'text/html', text: VIEW }]) })), null);
    assert.strictEqual(await host.mcpAppFromCall(call({ client: clientWith([{ mimeType: 'text/html;profile=mcp-app', text: '  ' }]) })), null);
    const huge = 'x'.repeat(1_100_000);
    assert.strictEqual(await host.mcpAppFromCall(call({ client: clientWith([{ mimeType: 'text/html;profile=mcp-app', text: huge }]) })), null);
    assert.strictEqual(await host.mcpAppFromCall(call({ client: { readResource: async () => { throw new Error('gone'); } } })), null);
});

test('the View is read once with a time-out, from the result\'s own _meta.ui when the cache has none', async () => {
    const c = call({ ui: null, callResult: { content: [], _meta: { ui: { resourceUri: 'ui://weather/view' } } } });
    await host.mcpAppFromCall(c);
    assert.strictEqual(c.client.reads.length, 1);
    assert.strictEqual(c.client.reads[0].params.uri, 'ui://weather/view');
    assert.ok(c.client.reads[0].options.timeout >= 1000);
});

test('a View becomes one McpApp surface with input, result and the validated network', { skip: WAITS_FOR_CORE }, async () => {
    const c = call();
    const shown = await host.mcpAppFromCall(c);
    assert.ok(shown, 'shown');
    const root = shown.messages[1].updateComponents.components[0];
    assert.deepStrictEqual(
        [root.component, root.title, root.serverName, root.resourceUri, root.toolName, root.toolInput, root.toolResult.structuredContent],
        ['McpApp', 'forecast', 'Weather', 'ui://weather/view', 'forecast', { place: 'Hillegom' }, { temp: 21 }],
    );
    assert.strictEqual(root.html, VIEW);
    assert.deepStrictEqual(root['@metadata'].extensions.beeflow_mcp_app, { connectDomains: ['https://api.weather.example'], resourceDomains: ['https://*.cdn.example'] });
    assert.ok(Object.hasOwn(c.turn.getState().surfaces, shown.surfaceIds[0]));
});

test('the tools cache keeps a tool\'s View and title, and only when the server sent them', () => {
    assert.deepStrictEqual(host.cachedMcpToolOf({ name: 'plain' }), { name: 'plain', description: '', inputSchema: { type: 'object', properties: {} } });
    assert.deepStrictEqual(host.cachedMcpToolOf({ name: 'f', description: 'd', annotations: { title: 'Forecast' }, _meta: { ui: { resourceUri: 'ui://w/v', visibility: ['app'] } } }), {
        name: 'f', description: 'd', inputSchema: { type: 'object', properties: {} }, title: 'Forecast', ui: { resourceUri: 'ui://w/v', visibility: ['app'] },
    });
});

test('after a call the server is looked up only on a turn with rich visuals, and a failing lookup shows nothing', async () => {
    const lookups = [];
    const shown = [];
    const base = { serverId: 'srv1', toolName: 'forecast', args: {}, result: {}, client: clientWith([]) };
    const getServer = async (id) => { lookups.push(id); throw new Error('store down'); };
    await host.offerMcpApp({ ...base, opts: { a2ui: turnWith(false), onA2ui: s => shown.push(s) }, getServer });
    await host.offerMcpApp({ ...base, opts: { a2ui: null, onA2ui: s => shown.push(s) }, getServer });
    assert.deepStrictEqual(lookups, []);
    await host.offerMcpApp({ ...base, opts: { a2ui: turnWith(true), onA2ui: s => shown.push(s) }, getServer });
    assert.deepStrictEqual(lookups, ['srv1']);
    assert.deepStrictEqual(shown, []);
});
