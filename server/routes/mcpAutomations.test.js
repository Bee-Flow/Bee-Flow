/**
 * The Automations MCP endpoint's protocol layer.
 *
 * The builder tools are covered by their own suites and the envelope by
 * automation/mcpBuilder.test.js; what is left here is the JSON-RPC contract a
 * client actually connects over, plus the fact that this endpoint reuses the
 * existing token rather than inventing a third one.
 */

const test = require('node:test');
const assert = require('node:assert/strict');

const automations = require('./mcpAutomations');
const studio = require('./mcpStudio');
const mcpServer = require('./mcpServer');

test('initialize advertises tools and carries the orientation instructions', async () => {
    const res = await automations.handleRpc({ id: 1, method: 'initialize' }, 'u1');
    assert.equal(res.jsonrpc, '2.0');
    assert.equal(res.id, 1);
    assert.equal(res.result.protocolVersion, mcpServer.PROTOCOL_VERSION);
    assert.equal(res.result.serverInfo.name, 'bee-flow-automations');
    assert.ok(res.result.capabilities.tools);
    // A client that never reads the guide invents step types the validator
    // rejects, so initialize is where that is said.
    assert.match(res.result.instructions, /automations_get_guide/);
    assert.match(res.result.instructions, /automationId/);
    // And the thing an agent must not assume: finalise is not activate.
    assert.match(res.result.instructions, /INACTIVE/);
});

test('all three MCP surfaces identify as different servers', async () => {
    // Same host, same token, three endpoints — a client that saw one name for
    // several would present one merged tool list.
    const names = await Promise.all([
        automations.handleRpc({ id: 1, method: 'initialize' }, 'u1'),
        studio.handleRpc({ id: 1, method: 'initialize' }, 'u1'),
        mcpServer.handleRpc({ id: 1, method: 'initialize' }, 'u1'),
    ]).then(rs => rs.map(r => r.result.serverInfo.name));
    assert.equal(new Set(names).size, 3, `server names collide: ${names.join(', ')}`);
});

test('ping answers and initialized is a notification', async () => {
    assert.deepEqual((await automations.handleRpc({ id: 2, method: 'ping' }, 'u1')).result, {});
    assert.equal(await automations.handleRpc({ method: 'notifications/initialized' }, 'u1'), null);
});

test('an unsupported method is a proper JSON-RPC error', async () => {
    const res = await automations.handleRpc({ id: 3, method: 'resources/list' }, 'u1');
    assert.equal(res.error.code, -32601);
    assert.match(res.error.message, /resources\/list/);
});

test('tools/call without a name is rejected as an invalid-params error', async () => {
    const res = await automations.handleRpc({ id: 4, method: 'tools/call', params: {} }, 'u1');
    assert.equal(res.error.code, -32602);
});

test('an unentitled user is advertised no tools rather than an error', async () => {
    // A user with no 'automations' feature cannot build automations. Answering
    // tools/list with an error makes the client fail to connect and tells the
    // operator nothing; an empty list is the honest, usable answer.
    const res = await automations.handleRpc({ id: 5, method: 'tools/list' }, 'nobody-with-this-id');
    assert.deepEqual(res.result.tools, []);
});

test('a tools/call from an unentitled user is a readable tool error', async () => {
    const res = await automations.handleRpc(
        { id: 6, method: 'tools/call', params: { name: 'automations_list' } },
        'nobody-with-this-id',
    );
    assert.equal(res.result.isError, true);
    assert.match(res.result.content[0].text, /not available on this account/);
});

test('revoking builder rights narrows the tools while the account keeps its published run actions', async () => {
    let builder = true;
    const deps = { entitled: async () => true, canBuild: async () => builder };
    const list = async () => (await automations.handleRpc({ id: 1, method: 'tools/list' }, 'u1', null, deps))
        .result.tools.map(tool => tool.name);
    assert.ok((await list()).includes('automations_create'));
    builder = false;
    const visible = await list();
    assert.ok(visible.includes('automations_run'));
    assert.ok(visible.includes('automations_list_runs'));
    assert.ok(!visible.includes('automations_create'));
    assert.ok(!visible.includes('automations_get_definition'));
    assert.ok(!visible.some(tool => tool.startsWith('builder_')));
    for (const name of ['automations_create', 'builder_finalize', 'automations_get_definition', 'builder_get_step']) {
        const call = { id: 2, method: 'tools/call', params: { name, arguments: {} } };
        const res = await automations.handleRpc(call, 'u1', null, deps);
        assert.equal(res.result.isError, true);
        assert.match(res.result.content[0].text, /Use Automations/);
    }
});

test('the endpoint accepts the token /mcp already mints', async () => {
    // Deliberately one credential for all three surfaces: another token type is
    // another secret to rotate and another way to get revocation wrong.
    const { token } = mcpServer.mintToken('user-xyz');
    assert.equal(mcpServer.parseToken(token).userId, 'user-xyz');
    // And an unknown token authenticates nobody on this path either.
    assert.equal(await mcpServer.authenticateToken('Bearer bfmcp.abc.short'), null);
});
