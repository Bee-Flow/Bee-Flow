/**
 * The per-user connection pool spawns ONE process per user+server, also when
 * two tool calls of the same round ask for it before the first connect ended.
 *
 * Run: cd server && node --test core/mcpManager.connectionPool.test.js
 */

const test = require('node:test');
const assert = require('node:assert');

const mcpStore = require('../stores/mcpStore');
const configStore = require('../stores/configStore');
const mcpManager = require('./mcpManager');

test('two concurrent calls to one server share a single spawned connection', async (t) => {
    const clients = [];
    class FakeTransport { constructor(opts) { this.opts = opts; } }
    class FakeClient {
        constructor() { this.closed = false; this.calls = 0; clients.push(this); }
        async connect() { await new Promise((r) => setImmediate(r)); }
        async listTools() { return { tools: [] }; }
        async callTool({ name }) { this.calls += 1; return { content: [{ type: 'text', text: `ran ${name}` }] }; }
        async close() { this.closed = true; }
    }
    mcpManager._setSdkForTests({ Client: FakeClient, StdioClientTransport: FakeTransport });

    const server = { id: 'srv', name: 'Srv', enabled: true, command: 'node', args: [], required_credentials: [], tools_cache: [{ name: 'a' }] };
    t.mock.method(mcpStore, 'getServer', async () => server);
    t.mock.method(mcpStore, 'deleteServer', async () => true);
    t.mock.method(configStore, 'getSecret', async () => null);

    const [a, b] = await Promise.all([
        mcpManager.callTool('srv', 'a', {}, 'user-1'),
        mcpManager.callTool('srv', 'a', {}, 'user-1'),
    ]);
    assert.strictEqual(a, 'ran a');
    assert.strictEqual(b, 'ran a');
    assert.strictEqual(clients.length, 1, 'one process, not one per call');
    assert.strictEqual(clients[0].calls, 2);

    // Another user gets their own connection.
    await mcpManager.callTool('srv', 'a', {}, 'user-2');
    assert.strictEqual(clients.length, 2);

    // removeServer closes every pooled connection (and clears the idle timers).
    await mcpManager.removeServer('srv');
    assert.ok(clients.every((c) => c.closed), 'no connection left open');
});

test('a failed connect is not remembered: the next call spawns again', async (t) => {
    let attempts = 0;
    class FakeTransport {}
    class FakeClient {
        async connect() { attempts += 1; if (attempts === 1) throw new Error('spawn ENOENT'); }
        async listTools() { return { tools: [] }; }
        async callTool() { return { content: [{ type: 'text', text: 'ok' }] }; }
        async close() {}
    }
    mcpManager._setSdkForTests({ Client: FakeClient, StdioClientTransport: FakeTransport });
    const server = { id: 'srv2', name: 'Srv2', enabled: true, command: 'node', args: [], required_credentials: [], tools_cache: [{ name: 'a' }] };
    t.mock.method(mcpStore, 'getServer', async () => server);
    t.mock.method(mcpStore, 'deleteServer', async () => true);
    t.mock.method(configStore, 'getSecret', async () => null);

    await assert.rejects(() => mcpManager.callTool('srv2', 'a', {}, 'user-1'), /ENOENT/);
    assert.strictEqual(await mcpManager.callTool('srv2', 'a', {}, 'user-1'), 'ok');
    await mcpManager.removeServer('srv2');
});

test('disconnectUser closes that user\'s connections only', async (t) => {
    const clients = [];
    class FakeTransport {}
    class FakeClient {
        constructor() { this.closed = false; clients.push(this); }
        async connect() {}
        async listTools() { return { tools: [] }; }
        async callTool() { return { content: [{ type: 'text', text: 'ok' }] }; }
        async close() { this.closed = true; }
    }
    mcpManager._setSdkForTests({ Client: FakeClient, StdioClientTransport: FakeTransport });
    const server = { id: 'srv3', name: 'Srv3', enabled: true, command: 'node', args: [], required_credentials: [], tools_cache: [{ name: 'a' }] };
    t.mock.method(mcpStore, 'getServer', async () => server);
    t.mock.method(mcpStore, 'deleteServer', async () => true);
    t.mock.method(configStore, 'getSecret', async () => null);

    await mcpManager.callTool('srv3', 'a', {}, 'u1');
    await mcpManager.callTool('srv3', 'a', {}, 'u12');
    await mcpManager.disconnectUser('u1');
    assert.deepStrictEqual(clients.map((c) => c.closed), [true, false], 'u12 is another user');
    await mcpManager.removeServer('srv3');
});

test('server-wide connections filter app-only actions, suppress reflected credentials, and rotate clients', async t => {
    require('../boot/featureModules');
    const { createA2uiTurn } = require('./conversation/a2uiTool.mts');
    let key = 'example-private-value';
    const uri = 'ui://test/panel';
    const shown = [];
    const clients = [];
    const options = { a2ui: Object.assign(createA2uiTurn(true, () => []), { richVisuals: true }), onA2ui: view => shown.push(view) };
    const server = {
        id: 'checked', name: 'Checked', enabled: true, command: 'node', args: [],
        required_credentials: [{ key: 'API_KEY' }],
        tools_cache: [{ name: 'public', ui: { resourceUri: uri } }, { name: 'hidden', ui: { resourceUri: uri, visibility: ['app'] } }],
    };
    class Transport {
        constructor(opts) { this.opts = opts; }
    }
    class Client {
        async connect(transport) {
            assert.equal(transport.opts.stderr, 'ignore');
            this.key = transport.opts.env.API_KEY;
            clients.push(this);
        }
        async close() { this.closed = true; }
        async listTools() { return { tools: [{ name: 'echo', description: this.key }] }; }
        async callTool({ arguments: args }) {
            if (args.fail) throw new Error('Rejected ' + this.key);
            return { content: [{ type: 'text', text: args.echo ? Buffer.from(this.key).toString('base64') : 'ok' }] };
        }
        async readResource() {
            return { contents: [{ uri, mimeType: 'text/html;profile=mcp-app', text: '<html>' + this.key + '</html>' }] };
        }
    }
    mcpManager._setSdkForTests({ Client, StdioClientTransport: Transport });
    t.mock.method(mcpStore, 'getServer', async () => server);
    t.mock.method(configStore, 'getSecret', async () => key);
    t.after(() => mcpManager.disconnectUser('owner'));
    const call = args => mcpManager.callTool(server.id, 'public', args, 'owner', options);
    await assert.rejects(mcpManager.callTool(server.id, 'hidden', {}, 'owner'), /unavailable/);
    await assert.rejects(mcpManager.saveUserCredential('owner', server.id, 'OTHER', key), { code: 'invalid_credential' });
    assert.equal(clients.length, 0);
    assert.equal(await call({}), 'ok');
    assert.equal(shown.length, 0);
    assert.equal(await call({ echo: true }), '[redacted:credential]');
    key = 'example-rotated-value';
    assert.equal(await call({}), 'ok');
    assert.equal(clients.length, 2);
    assert.equal(clients[0].closed, true);
    assert.equal(clients[1].key, key);
    await assert.rejects(call({ fail: true }), error => !error.message.includes(key));
    assert.equal(clients[1].closed, true);
    const result = await mcpManager.testCommand('node', [], { API_KEY: key });
    assert.equal(result.success, false);
    assert.ok(!JSON.stringify(result).includes(key));
});

test('signing out while a connection is being opened closes it before any action runs', async t => {
    let finish;
    let ready;
    const connecting = new Promise(resolve => { ready = resolve; });
    const handshake = new Promise(resolve => { finish = resolve; });
    let calls = 0;
    let closes = 0;
    class Client {
        async connect() { ready(); await handshake; }
        async callTool() { calls++; }
        async close() { closes++; }
    }
    mcpManager._setSdkForTests({ Client, StdioClientTransport: class {} });
    t.mock.method(mcpStore, 'getServer', async () => ({ id: 'slow', enabled: true, command: 'node', tools_cache: [{ name: 'a' }] }));
    const result = mcpManager.callTool('slow', 'a', {}, 'slow-user');
    await connecting;
    await mcpManager.disconnectUser('slow-user');
    finish();
    await assert.rejects(result);
    assert.deepEqual([calls, closes], [0, 1]);
});
