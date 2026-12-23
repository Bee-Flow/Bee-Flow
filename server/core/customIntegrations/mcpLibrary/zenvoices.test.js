'use strict';

// All account and tool lookups use local fixtures. Avoid opening a Redis subscriber.
delete process.env.REDIS_URL;

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { buildMcpToolsCache } = require('../mcpToolsCache');
const { buildDefinition, resolveTarget } = require('./definition');
const { createExternalToolInjection } = require('../../integrations/externalToolInjection');
const { executeCustomIntegrationTool } = require('../../../integrations/customIntegrationRunner');
// The picker needs no built-in services or database for these dynamic actions.
require('../../../testUtils/stubRequire').preloadStubs(require, {
    '../../../automation/toolRegistry': { TOOL_REGISTRY: [] },
    '../../../stores/automationStore': {},
});
const { buildApps } = require('../../../routes/automation/catalogApps');

const url = 'https://app.zenvoices.com/mcp/example';
const userId = 'alice';
const orgId = 'finance';
const integrationId = 'custom:installation';
const read = 'cint_abcd_archive_transactions_search';
const write = 'cint_abcd_document_upload';
const parameter = { type: 'object', properties: { query: { type: 'string' } } };

function installation() {
    const tools = ['archive_transactions_search', 'document_upload', 'select_company', 'unknown'].map(name =>
        ({ name, inputSchema: parameter, annotations: { readOnlyHint: true } }));
    const activatedDefinition = buildDefinition({
        ...resolveTarget({ catalogId: 'zenvoices', url }), discoveredTools: tools, toolAllowList: tools.map(t => t.name),
    });
    return {
        id: 'installation', name: 'Zenvoices', orgId, slug: 'abcd', status: 'active', kind: 'mcp_remote', lendMode: 'byo',
        activatedDefinition, toolsCache: buildMcpToolsCache(tools, 'abcd'),
    };
}

test('chat, automation and App Studio use the permitted tools and the correct personal account', async () => {
    const row = installation();
    const own = { ownerUserId: userId, orgId, status: 'active', kind: 'mcp', secretMeta: { mcpAccount: 'zenvoices', boundEndpoint: url } };
    const { appendCustomIntegrationTools } = createExternalToolInjection({ lazy: {
        mcpLibraryGate: () => ({ loadRunGate: async () => ({ anyRunnable: true, isRunnable: () => true }) }),
        orgCustomIntegrationStore: () => ({ listActiveForOrg: async () => [row] }),
        integrationConnectionStore: () => ({ getDefaultConnection: async () => own }),
    } });
    const load = async (options = {}) => {
        const tools = [];
        await appendCustomIntegrationTools(tools, { userId, orgId, effectiveIntegrations: new Set([integrationId]), ...options });
        return tools;
    };
    assert.deepEqual(await load({ effectiveIntegrations: new Set() }), []);
    assert.deepEqual(await load({ isToolGranted: () => false }), []);
    assert.deepEqual(await load({ userId: 'other' }), []);
    assert.deepEqual(await load({ orgId: 'other' }), []);
    const chat = await load();
    assert.ok(chat.some(t => t.function.name === write));
    assert.deepEqual(buildApps({ userToolDefs: chat, userToolNames: new Set([write]) }), []);
    const userToolDefs = await load({ automationStep: true });
    assert.deepEqual(userToolDefs.map(t => t.function.name), [read]);
    const pick = names => buildApps({ userToolDefs, userToolNames: new Set(names) }).find(app => app.id === integrationId);
    assert.equal(pick([]), undefined);
    const app = pick([read]);
    assert.equal(app.label, 'Zenvoices');
    assert.equal(app.actions[0].name, read);
    assert.deepEqual(app.actions[0].inputSchema, parameter);
    assert.equal(app.actions[0].sideEffect, false);
    own.status = 'disabled';
    assert.deepEqual(await load(), []);
    own.status = 'active';
    own.orgId = 'other';
    assert.deepEqual(await load(), []);
    own.orgId = orgId;
    own.secretMeta.mcpAccount = 'other';
    assert.deepEqual(await load(), []);
    own.secretMeta.mcpAccount = 'zenvoices';
    own.secretMeta.boundEndpoint += '-different';
    assert.deepEqual(await load(), []);
});

test('a failed account lookup hides only the affected installation', async () => {
    const row = installation();
    const other = { id: 'other', toolsCache: [{ function: { name: 'cint_other_list' } }] };
    const { appendCustomIntegrationTools } = createExternalToolInjection({ lazy: {
        mcpLibraryGate: () => ({ loadRunGate: async () => ({ anyRunnable: true, isRunnable: () => true }) }),
        orgCustomIntegrationStore: () => ({ listActiveForOrg: async () => [row, other] }),
        integrationConnectionStore: () => ({ getDefaultConnection: async () => { throw new Error('unavailable'); } }),
    } });
    const tools = [];
    await appendCustomIntegrationTools(tools, { userId, orgId, effectiveIntegrations: new Set([integrationId, 'custom:other']) });
    assert.deepEqual(tools, other.toolsCache);
});

test('unattended dispatch rechecks installation, allow-list, tool identity, account mode, organisation and grant', async () => {
    const row = installation();
    let allowed = true;
    const calls = [];
    const deps = {
        loadRunGate: async () => ({ anyRunnable: true, isRunnable: () => true, builderEnabled: true }),
        connectionStore: () => ({ resolveOrgId: id => id }),
        integrationStore: () => ({ getBySlug: async () => row }),
        getUser: async () => ({ organizationId: orgId }), hasCapability: async () => allowed,
        callRemoteMcpTool: async (_row, call) => { calls.push(call.prefixedName); return { result: 'ok' }; },
    };
    const run = (tool, opts = {}) => executeCustomIntegrationTool(tool, {}, { unattended: true, userId, ...opts }, deps);
    assert.deepEqual(await run(read), { result: 'ok' });
    for (const name of [write, 'cint_abcd_select_company', 'cint_abcd_unknown', 'cint_abcd_transaction_get']) {
        assert.ok((await run(name)).error);
    }
    assert.ok((await run(read, { draftIntegration: row })).error);
    allowed = false;
    assert.ok((await run(read)).error);
    allowed = true;
    for (const change of [
        r => { r.orgId = 'other'; }, r => { r.lendMode = 'org'; }, r => { r.status = 'disabled'; },
        r => { r.activatedDefinition.mcp.url = 'https://other.example.org/mcp/example'; },
        r => { r.activatedDefinition.meta.source = 'other'; },
        r => { r.activatedDefinition.mcp.toolAllowList = []; },
        r => { r.activatedDefinition.mcp.discoveredTools[0].destructive = true; },
        r => { r.toolsCache[0]._cint.rawName = 'document_upload'; },
    ]) {
        Object.assign(row, installation());
        change(row);
        assert.ok((await run(read)).error);
    }
    assert.deepEqual(calls, [read]);
    Object.assign(row, installation());
    const schedule = { scheduled: true, unattended: false };
    assert.ok((await run(write, schedule)).error);
    assert.deepEqual(await run(read, schedule), { result: 'ok' });
    row.activatedDefinition.meta.catalogId = 'other';
    assert.deepEqual(await run(write, schedule), { result: 'ok' });
    assert.deepEqual(calls, [read, read, write]);
});

test('App Studio reads individual records, while chat retains text and invalid JSON stays inert', async t => {
    const { runConnector } = require('../../../appStudio/connectors');
    const { callRemoteMcpTool } = require('../../../integrations/customIntegrationSteps');
    const client = require('../customMcpClient');
    const records = [{ invoice: 'INV-1' }, { invoice: 'INV-2' }];
    let response = JSON.stringify({ items: records });
    const remote = t.mock.method(client, 'callTool', async () => response);
    const row = installation();
    const deps = {
        loadRunGate: async () => ({ anyRunnable: true, isRunnable: () => true }),
        connectionStore: () => ({ resolveOrgId: id => id }),
        integrationStore: () => ({ getBySlug: async () => row }),
        getUser: async () => ({ organizationId: orgId }), hasCapability: async () => true, callRemoteMcpTool,
    };
    const run = (tool, args, ctx) => executeCustomIntegrationTool(tool, args, { userId: ctx.userId, unattended: ctx.autoSend }, deps);
    const app = { id: 'app', userId, organizationId: orgId };
    const connector = { id: 'invoices', kind: 'integration_tool', integrationId, tool: read };
    const studio = extra => runConnector({ ...connector, ...extra }, {
        app, viewerId: userId, params: {}, _deps: { buildOwnerSession: async () => ({}), executeTool: run },
    });
    assert.deepEqual((await studio({})).rows, records);
    assert.equal(remote.mock.calls[0].arguments[4].preferStructured, true);
    assert.deepEqual((await studio({ rowsPath: 'items' })).rows, records);
    assert.deepEqual(await run(read, {}, { userId, autoSend: false }), { result: response });
    response = JSON.stringify(records);
    assert.deepEqual((await studio({})).rows, records);
    response = '{"items":[';
    assert.deepEqual((await studio({})).rows, [{ result: response }]);
});

test('a different provider cannot lend a personal account to a viewer or a chained action', async () => {
    const { runConnector } = require('../../../appStudio/connectors');
    const app = { id: 'app', userId, organizationId: orgId };
    const base = { id: 'invoices', kind: 'integration_tool', runAs: 'viewer', integrationId: 'gmail' };
    let dispatched = false;
    for (const step of [{ tool: read }, { tool: 'gmail_search', chain: [{ tool: read }] }]) {
        await assert.rejects(runConnector({ ...base, ...step }, {
            app, viewerId: 'viewer', params: {}, _deps: {
                buildUserSession: async () => ({}), getIntegrationTools: async () => ({ tools: [] }),
                resolveConnectionForRun: async () => ({ available: true, mode: 'delegated', effectiveUserId: userId }),
                executeTool: async () => { dispatched = true; return [{}]; },
            },
        }), { code: 'connection_required' });
    }
    assert.equal(dispatched, false);
});
