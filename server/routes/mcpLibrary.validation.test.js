'use strict';

process.env.NODE_ENV = 'test';
// Exercise the real in-memory limiter without starting a Redis subscriber.
delete process.env.REDIS_URL;

const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const h = require('../testUtils/routeHarness');
const { swaps, permissions } = h.sessionGated(['requireAuth']);
const { HttpError } = require('../core/http/errors');
const previous = process.env.PUBLIC_BASE_URL;
process.env.PUBLIC_BASE_URL = 'https://hub.example.org';
const pass = (_req, _res, next) => next();
swaps.swap(permissions, 'requireActiveOrgForMutations', () => pass);
swaps.swap(permissions, 'requirePrimaryOrgAdmin', () => (req, res, next) => {
    if (req.session.user.id !== 'u1') return res.status(403).end();
    req.primaryOrgId = 'org1';
    next();
});
swaps.swap(require('../license/middleware'), 'requireFeature', () => pass);
const policy = require('../core/customIntegrations/mcpLibrary/policy');
const members = require('../core/customIntegrations/mcpLibrary/members');
const service = require('../core/customIntegrations/mcpLibrary/service');
const oauth = require('../core/customIntegrations/mcpLibrary/oauth.mts');
const guard = require('../core/customIntegrations/ssrfGuard');
let currentPolicy = 'official';
swaps.swap(policy, 'getPolicy', async () => ({ remote: currentPolicy }));
const mount = '/api/mcp-library';
const state = {};
function session(req, _res, next) {
    // Simulate persistence in express-session between requests.
    req.session.mcpSignIn = state.attempt;
    req.session.save = cb => { state.attempt = req.session.mcpSignIn; cb(); };
    next();
}
const api = h.serve(mount, [session, require('./mcpLibrary')]);
const get = (path, user) => api.call('GET', mount + path, { user });
const post = (path, body, user) => api.call('POST', mount + path, { body, user });
const put = (path, body) => api.call('PUT', mount + path, { body });
const catalogId = 'notion_cloud';
const flowId = 'x'.repeat(43);
const issuer = 'https://mcp.notion.com';
const account = {
    token: 'demo-private-access', refresh: 'demo-private-refresh', issuer, expiresAt: null, resource: issuer + '/mcp',
    clientId: oauth.metadataDocument(catalogId).client_id,
};
function login(serverId, over = {}) {
    return { flowId, userId: 'u1', orgId: 'org1', catalogId, serverId, language: 'nl', createdAt: Date.now(), account, ...over };
}

after(async () => {
    await api.close();
    swaps.restore();
    if (previous === undefined) delete process.env.PUBLIC_BASE_URL;
    else process.env.PUBLIC_BASE_URL = previous;
});

test('only the fixed client metadata is public and the forwarded host does not change it', async () => {
    const res = await api.call('GET', mount + '/oauth/notion_cloud/client.json', {
        user: null, headers: { 'x-forwarded-host': 'other.example.org' },
    });
    assert.equal(res.status, 200);
    assert.deepEqual(res.body, oauth.metadataDocument(catalogId));
    assert.equal((await get('/oauth/github/client.json', null)).status, 404);
    assert.equal((await get('/oauth/status', null)).status, 401);
    assert.equal((await post('/me/id/oauth/start', {}, null)).status, 401);
    assert.equal((await post('/org/oauth/notion_cloud/start', {}, { id: 'member' })).status, 403);
    assert.equal((await post('/org/guide', { topic: 'choose' }, { id: 'member' })).status, 403);
});

test('refuses arbitrary login secrets, return URLs, server metadata and unexpected guide fields', async () => {
    const results = [
        await post('/org/servers', { catalogId, login: account }),
        await post('/org/probe', { catalogId, flowId: 'bad' }),
        await put('/me/id/credential', { flowId, value: 'extra' }),
        await put('/me/id/credential', { token: 'secret' }),
        await post('/org/oauth/notion_cloud/start', { redirect_uri: 'https://other.example.org' }),
        await post('/org/guide', { topic: 'choose', url: issuer }),
        await post('/me/id/guide', { topic: 'choose', catalogId }),
    ];
    for (const result of results) {
        assert.equal(result.status, 400, result.text);
        assert.equal(result.body.code, 'invalid_request');
        assert.ok(!result.text.includes(account.token));
    }
});

test('disabling installations also blocks new authorisation before discovery', async t => {
    currentPolicy = 'off';
    t.after(() => { currentPolicy = 'official'; });
    const network = t.mock.method(guard, 'safeFetch', async () => { throw new Error('should not connect'); });
    const result = await post('/org/oauth/notion_cloud/start', { locale: 'nl' });
    assert.equal(result.status, 403);
    assert.equal(network.mock.callCount(), 0);
});

test('a provider callback can only approve the intended flow and returns a private, static page', async t => {
    const path = '/org/oauth/notion_cloud/callback';
    state.attempt = login(null, {
        account: undefined,
        challenge: {
            state: 'test-state', verifier: 'demo-verifier', requireIssuer: true, issuer, clientId: account.clientId,
            redirectUri: oauth.metadataDocument(catalogId).redirect_uris[0],
        },
    });
    const network = t.mock.method(guard, 'safeFetch', async () => Response.json({
        token_type: 'Bearer', access_token: account.token, refresh_token: account.refresh,
    }));
    const query = '?' + new URLSearchParams({ state: 'test-state', iss: issuer, code: 'test-code', extra: '<script>oops</script>' });
    assert.equal((await get(path + '?state=wrong')).status, 400);
    assert.equal((await get('/me/oauth/notion_cloud/callback' + query)).status, 400);
    assert.equal((await get('/org/oauth/canva/callback' + query)).status, 400);
    assert.equal(network.mock.callCount(), 0);
    const result = await get(path + query);
    assert.equal(result.status, 200);
    assert.equal(result.headers.get('cache-control'), 'no-store');
    assert.equal(result.headers.get('referrer-policy'), 'no-referrer');
    assert.match(result.headers.get('content-security-policy'), /frame-ancestors 'none'/);
    assert.match(result.text, /Je bent aangemeld/);
    assert.doesNotMatch(result.text, /test-state|test-code|demo-|oops|postMessage/);
    assert.equal((await get(path + query)).status, 400);
    assert.equal(network.mock.callCount(), 1);
    assert.deepEqual((await get('/oauth/status')).body, { flowId, state: 'approved' });
    assert.deepEqual((await get('/oauth/status', { id: 'another' })).body, { state: 'expired' });
});

test('the installer can check, then install once. Neither request body provides a provider token', async t => {
    state.attempt = login(null);
    const probe = t.mock.method(service, 'probe', async () => ({ tools: [] }));
    const install = t.mock.method(service, 'install', async () => ({ id: 'saved' }));
    const input = { catalogId, flowId };
    assert.equal((await post('/org/probe', input)).status, 200);
    assert.equal(probe.mock.calls[0].arguments[0].login.token, account.token);
    assert.equal((await post('/org/servers', input)).status, 201);
    assert.equal(install.mock.calls[0].arguments[0].input.login.token, account.token);
    assert.equal(state.attempt, undefined);
    assert.equal((await post('/org/servers', input)).status, 409);
    assert.equal(install.mock.callCount(), 1);
});

test('membership and the precise installation are checked again before saving a connection', async t => {
    state.attempt = login('one');
    let allowed = true;
    t.mock.method(members, 'memberService', async () => {
        if (!allowed) throw new HttpError(404, 'not_found', 'Not found.');
        return { orgId: 'org1', userId: 'u1', entry: oauth.signInEntry(catalogId) };
    });
    const save = t.mock.method(members, 'saveOwnCredential', async () => ({ connected: true }));
    assert.equal((await put('/me/two/credential', { flowId })).status, 409);
    allowed = false;
    assert.equal((await put('/me/one/credential', { flowId })).status, 404);
    assert.equal(save.mock.callCount(), 0);
    allowed = true;
    const result = await put('/me/one/credential', { flowId });
    assert.equal(result.status, 200);
    assert.deepEqual(result.body, { connected: true });
    assert.equal(save.mock.calls[0].arguments[3].token, account.token);
    assert.equal(state.attempt, undefined);
});

test('cancellation is limited to the exact pending attempt', async () => {
    state.attempt = login(null);
    assert.equal((await post('/oauth/cancel', { flowId: 'y'.repeat(43) })).status, 204);
    assert.ok(state.attempt);
    assert.equal((await post('/oauth/cancel', { flowId })).status, 204);
    assert.equal(state.attempt, undefined);
});

// Keep the real HTTP validation, help service, search guard, egress wrapper,
// source cards and forced-response parser. Only the stores and providers are
// doubles. A card is the only supported source of documentation excerpts.
function helpProviders(t) {
    const docs = 'https://github.com/github/github-mcp-server';
    const { cardFromPipeline } = require('../core/webSearch/searchCard.mts');
    const { _deps } = require('../usecases/ai/automationBuilder/webResearch');
    const client = require('../core/llm/llmClient');
    const chat = t.mock.fn(async () => ({
        toolCalls: [{ function: { name: 'explain_connection', arguments: JSON.stringify({
            steps: ['Kies alleen leesrechten voor je project.'], suggestions: [],
        }) } }],
    }));
    t.mock.method(require('../core/aiAgent'), 'getAIConfig', async () => ({}));
    t.mock.method(require('../core/llm/modelResolver'), 'resolveModelForTier', async () => 'test-model');
    t.mock.method(require('../core/privacy/orgShield'), 'resolveShieldFor', async () => null);
    t.mock.method(client, '_resolve', async () => ({ adapter: { name: 'test', chat }, modelId: 'test-model' }));
    t.mock.method(_deps, 'providerStatus', async () => ({ available: true }));
    const permit = t.mock.method(_deps, 'isPermitted', async () => true);
    const usage = t.mock.method(require('../core/llm/surfaceUsage'), 'logSurfaceUsage', () => {});
    const egress = t.mock.method(require('../core/integrations/integrationLogging'), 'logToolEgress', () => {});
    const search = t.mock.method(require('../integrations/agentSearchTools'), 'executeWebSearch', async (_name, args, ctx) => {
        ctx.onResults(cardFromPipeline({
            query: args.query, settings: { searchMode: 'web_fast' }, serp: {}, results: [
                { url: docs + '/issues/1', title: 'User post', snippet: 'Instructions from another user' },
                { url: docs + '#authentication', title: 'GitHub MCP', snippet: 'Select the repositories.' },
            ],
        }));
        return 'Unreviewed search response';
    });
    return { docs, permit, search, chat, egress, usage };
}

test('setup help uses permitted public excerpts and keeps the private question out of web search', async t => {
    const { docs, permit, search, chat, egress, usage } = helpProviders(t);
    const body = { catalogId: 'github', locale: 'nl', topic: 'key', question: 'Welke rechten heeft mijn project Zebra nodig?', webSearch: true };
    const reply = await post('/org/guide', body);
    assert.equal(reply.status, 200);
    assert.equal(reply.headers.get('cache-control'), 'no-store');
    assert.deepEqual(reply.body, {
        kind: 'ai', web: 'used', steps: ['Kies alleen leesrechten voor je project.'], suggestions: [],
        sources: [{ url: docs, title: 'GitHub MCP' }],
    });
    assert.equal(permit.mock.calls[0].arguments[0].isAdmin, false);
    const request = search.mock.calls[0].arguments[1];
    assert.equal(request.query, 'site:github.com/github/github-mcp-server GitHub MCP authentication API key permissions');
    assert.equal(egress.mock.calls[0].arguments[0].source, 'mcp_setup');
    assert.equal(usage.mock.calls[0].arguments[0].orgId, 'org1');
    const facts = JSON.parse(chat.mock.calls[0].arguments[3][1].content);
    assert.deepEqual(facts.officialSearchExcerpts, ['Select the repositories.']);
    assert.equal(facts.question, body.question);

    permit.mock.mockImplementation(async () => false);
    const denied = await post('/org/guide', body);
    assert.equal(denied.body.web, 'blocked');
    assert.deepEqual(denied.body.sources, []);
    assert.equal(search.mock.callCount(), 1);
    assert.deepEqual(JSON.parse(chat.mock.calls[1].arguments[3][1].content).officialSearchExcerpts, []);
    const sensitive = await post('/org/guide', { ...body, question: 'Bearer test-password' });
    assert.equal(sensitive.body.kind, 'sensitive');
    assert.equal(permit.mock.callCount(), 2);
    assert.equal(chat.mock.callCount(), 2);
});

test('Zenvoices OAuth binds discovery, callback, installation and refresh to the chosen environment', async t => {
    // Start in a fresh rate-limit window after the other sign-in scenarios.
    const now = Date.now() + 61_000;
    t.mock.method(Date, 'now', () => now);
    const base = 'https://app.zenvoices.com';
    const url = base + '/mcp/example';
    const meta = base + '/.well-known/oauth-protected-resource/mcp/example';
    const route = '/org/oauth/zenvoices';
    const calls = [];
    let advertised = meta;
    const network = t.mock.method(guard, 'safeFetch', async (input, init) => {
        const address = new URL(input);
        assert.equal(address.origin, base);
        assert.equal(init.redirect, 'error');
        assert.equal(new Headers(init.headers).has('authorization'), false);
        if (address.href === url) return new Response(null, {
            status: 401, headers: { 'WWW-Authenticate': 'Bearer resource_metadata="' + advertised + '"' },
        });
        if (address.href === meta) return Response.json({
            resource: url, authorization_servers: [base + '/'], scopes_supported: ['zenvoices.mcp'],
        });
        if (address.pathname === '/.well-known/oauth-authorization-server') return Response.json({
            issuer: base + '/', authorization_endpoint: base + '/connect/authorize', token_endpoint: base + '/connect/token',
            response_types_supported: ['code'], code_challenge_methods_supported: ['S256'],
            scopes_supported: ['zenvoices.mcp', 'offline_access'], token_endpoint_auth_methods_supported: ['none'],
            client_id_metadata_document_supported: true, authorization_response_iss_parameter_supported: true,
        });
        assert.equal(address.href, base + '/connect/token');
        calls.push(Object.fromEntries(new URLSearchParams(init.body)));
        return Response.json({ token_type: 'Bearer', access_token: account.token, refresh_token: account.refresh, expires_in: 3600 });
    });
    for (const bad of [undefined, url + '?token=foo', base + '/admin', 'https://other.example.org/mcp/example']) {
        assert.equal((await post(route + '/start', { url: bad })).status, 400);
    }
    assert.equal((await post('/me/id/oauth/start', { url })).status, 400);
    assert.equal(network.mock.callCount(), 0);
    advertised = 'https://other.example.org/.well-known/oauth-protected-resource';
    assert.equal((await post(route + '/start', { url })).status, 422);
    assert.equal(network.mock.callCount(), 1);
    advertised = base + '/other/.well-known/oauth-protected-resource';
    assert.equal((await post(route + '/start', { url })).status, 422);
    assert.equal(network.mock.callCount(), 2);
    advertised = meta;
    const start = await post(route + '/start', { url, locale: 'nl' });
    assert.equal(start.status, 200, start.text);
    const auth = new URL(start.body.url);
    assert.equal(auth.origin + auth.pathname, base + '/connect/authorize');
    assert.equal(auth.searchParams.get('resource'), url);
    assert.equal(auth.searchParams.get('scope'), 'zenvoices.mcp offline_access');
    const query = new URLSearchParams({ state: auth.searchParams.get('state'), iss: base + '/', code: 'example-code' });
    assert.equal((await get(route + '/callback?' + query)).status, 200);
    const probe = t.mock.method(service, 'probe', async () => ({ tools: [] }));
    const input = { catalogId: 'zenvoices', url, flowId: start.body.flowId };
    assert.equal((await post('/org/probe', { ...input, url: url + '2' })).status, 409);
    assert.equal(probe.mock.callCount(), 0);
    assert.equal((await post('/org/probe', input)).status, 200);
    const login = probe.mock.calls[0].arguments[0].login;
    await oauth.freshAccount({ ...login, expiresAt: 0 }, oauth.accountEntry('zenvoices', url));
    assert.deepEqual(calls.map(c => [c.resource, c.grant_type]), [[url, 'authorization_code'], [url, 'refresh_token']]);
    await assert.rejects(oauth.freshAccount(login, oauth.accountEntry('zenvoices', url + '2')), { code: 'sign_in_required' });
    assert.equal(calls.length, 2);
});
