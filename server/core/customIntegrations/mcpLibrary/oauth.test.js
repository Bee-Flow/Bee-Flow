'use strict';

const { it, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const guard = require('../ssrfGuard');
const oauth = require('./oauth.mts');
const credentials = require('./credentials');
const deps = require('./deps');

const origin = 'https://hub.example.org';
const issuer = 'https://mcp.notion.com';
const resource = issuer + '/mcp';
const clientId = origin + '/api/mcp-library/oauth/notion_cloud/client.json';
const who = { userId: 'owner', orgId: 'acme', catalogId: 'notion_cloud', serverId: null };
const entry = oauth.signInEntry(who.catalogId);
const grant = { access_token: 'demo-access-token', refresh_token: 'demo-refresh-token', token_type: 'Bearer', expires_in: 3600, scope: 'default' };
const originalOrigin = process.env.PUBLIC_BASE_URL;
beforeEach(() => { process.env.PUBLIC_BASE_URL = origin; });
afterEach(() => {
    if (originalOrigin === undefined) delete process.env.PUBLIC_BASE_URL;
    else process.env.PUBLIC_BASE_URL = originalOrigin;
});

// Use the actual SDK including PKCE, metadata parsing and form encoding.
// Only the network boundary is replaced.
function network(t, overrides = {}) {
    const calls = [];
    t.mock.method(guard, 'safeFetch', async (input, init) => {
        const url = new URL(input);
        assert.equal(init.redirect, 'error');
        assert.equal(url.origin, issuer);
        if (url.pathname === '/.well-known/oauth-protected-resource/mcp') {
            return Response.json({ resource, authorization_servers: [issuer], scopes_supported: ['default'], ...overrides.resource });
        }
        if (url.pathname === '/.well-known/oauth-authorization-server') {
            return Response.json({
                issuer, authorization_endpoint: issuer + '/authorize', token_endpoint: issuer + '/token',
                token_endpoint_auth_methods_supported: ['none'], response_types_supported: ['code'],
                code_challenge_methods_supported: ['S256'], authorization_response_iss_parameter_supported: true,
                client_id_metadata_document_supported: true, ...overrides.provider,
            });
        }
        assert.equal(url.href, issuer + '/token');
        assert.equal(init.method, 'POST');
        calls.push(Object.fromEntries(new URLSearchParams(init.body)));
        return Response.json({ ...grant, ...overrides.token });
    });
    return calls;
}

function callback(attempt) {
    return { iss: issuer, state: attempt.challenge.state, code: 'example-code' };
}

it('publishes metadata only for reviewed providers on a configured public HTTPS origin', () => {
    const client = oauth.metadataDocument(who.catalogId);
    assert.deepEqual(client.redirect_uris, ['org', 'me'].map(path => origin + '/api/mcp-library/' + path + '/oauth/notion_cloud/callback'));
    assert.equal(client.client_id, clientId);
    assert.equal(client.token_endpoint_auth_method, 'none');
    for (const id of ['github', 'unknown', '__proto__']) assert.equal(oauth.metadataDocument(id), null);
    for (const unsafe of ['http://public.org', 'https://localhost', 'https://127.0.0.1', 'https://192.168.3.8', 'https://a:b@host.org', origin + '/test']) {
        process.env.PUBLIC_BASE_URL = unsafe;
        assert.equal(oauth.metadataDocument(who.catalogId), null, unsafe);
    }
});

it('binds authorization and exchange to the resource, PKCE verifier, callback and public client', async t => {
    const calls = network(t);
    const { attempt, url } = await oauth.begin(who, 'nl-NL');
    const params = new URL(url).searchParams;
    assert.equal(attempt.language, 'nl');
    assert.equal(params.get('resource'), resource);
    assert.equal(params.get('client_id'), clientId);
    assert.equal(params.get('scope'), 'default');
    assert.equal(params.get('code_challenge_method'), 'S256');
    const verifier = attempt.challenge.verifier;
    assert.equal(params.get('code_challenge'), createHash('sha256').update(verifier).digest('base64url'));
    assert.equal(params.get('state'), attempt.challenge.state);
    assert.notEqual(attempt.flowId, attempt.challenge.state);
    assert.ok(!url.includes(verifier));
    const query = callback(attempt);
    assert.deepEqual(oauth.status(attempt, who.userId), { flowId: attempt.flowId, state: 'waiting' });
    assert.equal(await oauth.complete(attempt, who, query), true);
    assert.equal(await oauth.complete(attempt, who, query), false);
    assert.equal(attempt.challenge, undefined);
    assert.deepEqual(calls, [{
        client_id: clientId, code: query.code, code_verifier: verifier, grant_type: 'authorization_code', resource,
        redirect_uri: origin + '/api/mcp-library/org/oauth/notion_cloud/callback',
    }]);
    assert.deepEqual(oauth.status(attempt, who.userId), { state: 'approved', flowId: attempt.flowId });
    assert.equal(oauth.approved(attempt, who, attempt.flowId).refresh, grant.refresh_token);
    assert.equal(oauth.approved(attempt, who, attempt.flowId).token, grant.access_token);
    assert.throws(() => oauth.approved(attempt, who, query.state), { code: 'sign_in_required' });
});

it('separates users, organisations, installations, catalogue entries and sign-in attempts', async t => {
    const calls = network(t);
    const member = { ...who, serverId: 'installation' };
    const { attempt, url } = await oauth.begin(member, 'en');
    assert.equal(new URL(url).searchParams.get('redirect_uri'), origin + '/api/mcp-library/me/oauth/notion_cloud/callback');
    const query = callback(attempt);
    assert.equal(await oauth.complete(attempt, member, { ...query, state: attempt.flowId }), false);
    const wrong = [who, { ...member, userId: 'other' }, { ...member, orgId: 'other' },
        { ...member, serverId: 'another-install' }, { ...member, catalogId: 'canva' }];
    for (const person of wrong) assert.equal(await oauth.complete(attempt, person, query), false);
    assert.equal(calls.length, 0);
    assert.equal(await oauth.complete(attempt, member, query), true);
    for (const person of wrong) assert.throws(() => oauth.approved(attempt, person, attempt.flowId), { code: 'sign_in_required' });
    assert.deepEqual(oauth.status(attempt, 'different-user'), { state: 'expired' });
    attempt.createdAt -= 600_000;
    assert.throws(() => oauth.approved(attempt, member, attempt.flowId), { code: 'sign_in_required' });
});

it('rejects missing or unexpected issuers, denial, duplicate query keys and expired attempts before token exchange', async t => {
    const calls = network(t);
    for (const change of [{ iss: 'https://other.example.org' }, { iss: undefined }, { code: ['x', 'y'] }, { error: 'declined' }]) {
        const { attempt } = await oauth.begin(who, 'nl');
        assert.equal(await oauth.complete(attempt, who, { ...callback(attempt), ...change }), false);
        assert.equal(oauth.status(attempt, who.userId).state, 'failed');
        assert.equal(attempt.account, undefined);
    }
    const { attempt } = await oauth.begin(who, 'en');
    attempt.createdAt -= 600_000;
    assert.equal(await oauth.complete(attempt, who, callback(attempt)), false);
    assert.equal(calls.length, 0);
});

for (const [label, change] of Object.entries({
    resource: { resource: { resource: issuer + '/other' } },
    permissions: { resource: { scopes_supported: ['write'] } },
    token: { provider: { token_endpoint: issuer + '/other' } },
    website: { provider: { authorization_endpoint: 'https://other.example.org/authorize' } },
    PKCE: { provider: { code_challenge_methods_supported: ['plain'] } },
    registration: { provider: { client_id_metadata_document_supported: false } },
})) {
    it('does not silently accept new provider settings for ' + label, async t => {
        network(t, change);
        await assert.rejects(oauth.begin(who, 'en'), { code: 'sign_in_provider' });
    });
}

it('refuses a broader grant than was requested', async t => {
    network(t, { token: { scope: 'default admin' } });
    const { attempt } = await oauth.begin(who, 'en');
    assert.equal(await oauth.complete(attempt, who, callback(attempt)), false);
    assert.equal(attempt.account, undefined);
});

it('keeps refresh credentials in the vault, bound to the owner, origin and service', async t => {
    const calls = network(t);
    const { attempt } = await oauth.begin(who, 'en');
    assert.equal(await oauth.complete(attempt, who, callback(attempt)), true);
    const login = { ...attempt.account, expiresAt: Date.now() - 1, refresh: 'demo-old-refresh-token' };
    const connection = {
        provider: 'custom:server', orgId: who.orgId, id: 'my-connection', ownerUserId: who.userId,
        secret: { login }, secretMeta: { boundEndpoint: resource, mcpAccount: entry.id },
    };
    let saved;
    t.mock.method(deps, 'connStore', () => ({
        async renewMcpAccount(binding, renew) {
            assert.equal(binding.endpoint, resource);
            assert.equal(binding.catalogId, entry.id);
            assert.equal(binding.ownerUserId, who.userId);
            saved = await renew(login);
            return saved;
        },
    }));
    assert.deepEqual(await credentials.forRun(connection, who.userId, resource, entry.id), { token: grant.access_token });
    assert.equal(saved.refresh, grant.refresh_token);
    assert.deepEqual(calls[1], { grant_type: 'refresh_token', resource, client_id: clientId, refresh_token: login.refresh });
    assert.equal(await oauth.freshAccount(saved, entry), saved);
    assert.equal(calls.length, 2);
    await assert.rejects(credentials.forRun(connection, 'other', resource), { code: 'sign_in_required' });
    await assert.rejects(credentials.forRun(connection, who.userId, issuer + '/other'), { code: 'sign_in_required' });
    await assert.rejects(credentials.forRun({ ...connection, secretMeta: {} }, who.userId, resource, entry.id), { code: 'sign_in_required' });
    await assert.rejects(oauth.freshAccount({ ...login, refresh: undefined }, entry), { code: 'sign_in_required' });
    process.env.PUBLIC_BASE_URL = 'https://another.example.org';
    await assert.rejects(oauth.freshAccount(saved, entry), { code: 'sign_in_required' });
});

it('pins a separate authorisation host and path without ever sending it a token for the MCP resource', async t => {
    const person = { ...who, catalogId: 'monday_cloud' };
    const host = 'https://auth.monday.com';
    const service = 'https://mcp.monday.com/mcp';
    const expected = host + '/mcp';
    const calls = [];
    let moved = false;
    t.mock.method(guard, 'safeFetch', async (input, init) => {
        const { href } = new URL(input);
        assert.equal(new Headers(init.headers).has('authorization'), false);
        assert.equal(init.redirect, 'error');
        if (href === 'https://mcp.monday.com/.well-known/oauth-protected-resource/mcp') {
            return Response.json({ resource: service, authorization_servers: [expected] });
        }
        if (href === host + '/.well-known/oauth-authorization-server/mcp') {
            return Response.json({
                issuer: expected, authorization_endpoint: host + '/oauth2/authorize',
                token_endpoint: (moved ? 'https://mcp.monday.com' : host) + '/oauth_ms/oauth/token',
                token_endpoint_auth_methods_supported: ['none'], response_types_supported: ['code'],
                code_challenge_methods_supported: ['S256'], client_id_metadata_document_supported: true,
            });
        }
        assert.equal(href, host + '/oauth_ms/oauth/token');
        assert.equal(init.method, 'POST');
        calls.push(Object.fromEntries(new URLSearchParams(init.body)));
        return Response.json(grant);
    });
    const { attempt, url } = await oauth.begin(person, 'nl');
    assert.equal(url.split('?')[0], host + '/oauth2/authorize');
    assert.equal(new URL(url).searchParams.get('resource'), service);
    assert.ok(await oauth.complete(attempt, person, { ...callback(attempt), iss: expected }));
    assert.equal(calls[0].resource, service);
    assert.equal(oauth.approved(attempt, person, attempt.flowId).issuer, expected);
    moved = true;
    await assert.rejects(oauth.begin(person, 'nl'), { code: 'sign_in_provider' });
    assert.equal(calls.length, 1);
    process.env.PUBLIC_BASE_URL = origin + ':8443';
    assert.equal(oauth.metadataDocument(person.catalogId), null);
});
