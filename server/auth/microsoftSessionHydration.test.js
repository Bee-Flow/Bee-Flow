// @typecheck
/**
 * resolveMicrosoftSession: a Microsoft-only session for Outlook next to
 * whatever the caller's session is (Google SSO, Nextcloud, an automation shim).
 *
 * Pins: a Microsoft session passes through untouched; an automation session's
 * `automationProviders.microsoft` is used before the vault; otherwise the vault
 * credential; the caller's own (Google) tokens are never overwritten, and a
 * token refreshed on the shim lands in the vault.
 *
 * Run: cd server && node --test auth/microsoftSessionHydration.test.js
 */

delete process.env.REDIS_URL;
const test = require('node:test');
const assert = require('node:assert');
const { installResolveStub } = require('../testUtils/stubRequire');

let credFixture = null;
const lookups = [];
const upserts = [];

const graphCalls = [];
const restore = installResolveStub({
    '../../auth/permissions': { requireAuth: (_req, _res, next) => next() },
    '../../integrations/msGraphClient': {
        isMicrosoftConnected: require('../integrations/msGraphClient').isMicrosoftConnected,
        graphFetch: async (path) => { graphCalls.push(path); return { value: [] }; },
    },
    '../../integrations/outlookTools': {},
    './automationAuth': {
        getProviderAuth: async (userId, provider) => { lookups.push({ userId, provider }); return credFixture; },
    },
    '../stores/automationCredentialStore': {
        upsertCredential: async (row) => { upserts.push(row); },
    },
});

const { resolveMicrosoftSession, hydrateMicrosoftSessionFromVault } = require('./microsoftSessionHydration');

test.after(() => restore());
test.beforeEach(() => { credFixture = null; lookups.length = 0; upserts.length = 0; });

const googleSession = () => ({
    user: { id: 'u1', email: 'anna@example.com' },
    oauthProvider: 'google',
    accessToken: 'google-at',
    refreshToken: 'google-rt',
});

test('a Microsoft session is returned as it is, without a vault lookup', async () => {
    const session = { user: { id: 'u1' }, oauthProvider: 'microsoft', accessToken: 'ms-at' };
    assert.strictEqual(await resolveMicrosoftSession(session), session);
    assert.strictEqual(lookups.length, 0);
});

test('a Google session gets a Microsoft-only shim from the vault and keeps its own tokens', async () => {
    credFixture = { userId: 'u1', orgId: 'o1', accessToken: 'ms-at', refreshToken: 'ms-rt', scope: 'Mail.Send offline_access' };
    const session = googleSession();
    const shim = await resolveMicrosoftSession(session);

    assert.deepStrictEqual(lookups, [{ userId: 'u1', provider: 'microsoft' }]);
    assert.notStrictEqual(shim, session);
    assert.strictEqual(shim.oauthProvider, 'microsoft');
    assert.strictEqual(shim.oauthTokenSource, 'connector');
    assert.strictEqual(shim.accessToken, 'ms-at');
    assert.strictEqual(shim.refreshToken, 'ms-rt');
    assert.strictEqual(shim.oauthScope, 'Mail.Send offline_access');
    // The caller's session is untouched.
    assert.strictEqual(session.oauthProvider, 'google');
    assert.strictEqual(session.accessToken, 'google-at');
    assert.strictEqual(session.refreshToken, 'google-rt');
});

test('no Microsoft credential → null', async () => {
    credFixture = null;
    assert.strictEqual(await resolveMicrosoftSession(googleSession()), null);
    assert.strictEqual(await resolveMicrosoftSession({}), null, 'no user → no lookup, null');
    assert.strictEqual(await resolveMicrosoftSession(null), null);
});

test('an automation session uses automationProviders.microsoft before the vault', async () => {
    const msCred = { userId: 'u2', orgId: 'o2', accessToken: 'automation-ms-at', refreshToken: 'automation-ms-rt' };
    const automation = {
        userId: 'u2', oauthProvider: 'google', accessToken: 'g', refreshToken: 'g-rt',
        automationProviders: { google: { accessToken: 'g' }, microsoft: msCred },
    };
    const shim = await resolveMicrosoftSession(automation);
    assert.strictEqual(lookups.length, 0, 'no vault read when the automation already carries the credential');
    assert.strictEqual(shim.accessToken, 'automation-ms-at');
    assert.strictEqual(shim.userId, 'u2');
});

test('the userId argument wins for sessions without a user (automation shims)', async () => {
    credFixture = { userId: 'u3', orgId: 'o3', accessToken: 'ms-at' };
    const shim = await resolveMicrosoftSession({ oauthProvider: 'nextcloud', accessToken: 'nc' }, 'u3');
    assert.deepStrictEqual(lookups, [{ userId: 'u3', provider: 'microsoft' }]);
    assert.strictEqual(shim.accessToken, 'ms-at');
});

test('a token refreshed on the shim is written to the vault, not to the caller session', async () => {
    credFixture = { userId: 'u1', orgId: 'o1', accessToken: 'old-at', refreshToken: 'old-rt', scope: 'Mail.Send' };
    const session = googleSession();
    const shim = await resolveMicrosoftSession(session);

    // What msGraphClient.refreshAccessToken does after a 401.
    shim.accessToken = 'new-at';
    shim.refreshToken = 'new-rt';
    await shim.save();

    assert.strictEqual(upserts.length, 1);
    assert.deepStrictEqual(upserts[0], {
        userId: 'u1', orgId: 'o1', provider: 'microsoft',
        accessToken: 'new-at', refreshToken: 'new-rt', expiresAt: null, scope: 'Mail.Send',
    });
    assert.strictEqual(credFixture.accessToken, 'new-at', 'the source credential follows (automation sessions reuse it)');
    assert.strictEqual(session.accessToken, 'google-at');
    assert.strictEqual(session.refreshToken, 'google-rt');
});

test('a delayed Graph save cannot replace a newer Microsoft connection', async () => {
    credFixture = { userId: 'u1', orgId: 'o1', accessToken: 'old', version: 'before' };
    const shim = await resolveMicrosoftSession(googleSession());
    const store = require('../stores/automationCredentialStore');
    const original = store.upsertCredential;
    let observed;
    store.upsertCredential = async (_, version) => { observed = version; throw new Error('reconnected'); };
    try {
        shim.accessToken = 'late';
        await shim.save();
        assert.strictEqual(observed, 'before');
        assert.strictEqual(credFixture.accessToken, 'old');
    } finally { store.upsertCredential = original; }
});

test('save() survives a vault write failure and still calls back', async () => {
    credFixture = { userId: 'u1', orgId: 'o1', accessToken: 'at' };
    const shim = await resolveMicrosoftSession(googleSession());
    const store = require('../stores/automationCredentialStore');
    const original = store.upsertCredential;
    store.upsertCredential = async () => { throw new Error('db down'); };
    try {
        let called = false;
        await shim.save(() => { called = true; });
        assert.strictEqual(called, true);
    } finally {
        store.upsertCredential = original;
    }
});

test('hydrateMicrosoftSessionFromVault still never mixes providers', async () => {
    credFixture = { accessToken: 'ms-at' };
    const session = googleSession();
    assert.strictEqual(await hydrateMicrosoftSessionFromVault(session), false);
    assert.strictEqual(session.oauthProvider, 'google');
    assert.strictEqual(session.accessToken, 'google-at');
});

// ── A shared mailbox needs the .Shared scopes ───────────────────────────────

test('shared mailbox: a Microsoft login without the .Shared scopes gives way to a vault credential that has them', async () => {
    credFixture = { userId: 'u1', orgId: 'o1', accessToken: 'vault-at', refreshToken: 'vault-rt', scope: 'Mail.Read Mail.Send Mail.Read.Shared Mail.Send.Shared' };
    const sso = { user: { id: 'u1' }, oauthProvider: 'microsoft', accessToken: 'sso-at', oauthScope: 'openid Mail.Read Mail.Send' };
    const shim = await resolveMicrosoftSession(sso, null, { needsSharedMailbox: true });
    assert.notStrictEqual(shim, sso);
    assert.strictEqual(shim.accessToken, 'vault-at');
    assert.strictEqual(sso.accessToken, 'sso-at', 'the login session is left alone');
    // Without the need, the login session is used as it always was.
    assert.strictEqual(await resolveMicrosoftSession(sso), sso);
});

test('shared mailbox: the login session stays when it already has the scopes, records none, or the vault has nothing better', async () => {
    const granted = { user: { id: 'u1' }, oauthProvider: 'microsoft', accessToken: 'sso-at', oauthScope: 'Mail.Read.Shared Mail.Send.Shared' };
    assert.strictEqual(await resolveMicrosoftSession(granted, null, { needsSharedMailbox: true }), granted);
    const unknown = { user: { id: 'u1' }, oauthProvider: 'microsoft', accessToken: 'sso-at' };
    assert.strictEqual(await resolveMicrosoftSession(unknown, null, { needsSharedMailbox: true }), unknown);
    assert.strictEqual(lookups.length, 0, 'no vault read when the session can already say');
    credFixture = { userId: 'u1', orgId: 'o1', accessToken: 'vault-at', scope: 'Mail.Read' };
    const narrow = { user: { id: 'u1' }, oauthProvider: 'microsoft', accessToken: 'sso-at', oauthScope: 'Mail.Read' };
    assert.strictEqual(await resolveMicrosoftSession(narrow, null, { needsSharedMailbox: true }), narrow,
        'then the tool answers with the reconnect message');
});

// ── Any feature can name the scopes it needs ────────────────────────────────

test('scopeSatisfies: a login from before a reconnect gives way to the vault grant that has the scopes', async () => {
    const hasTeams = (scope) => /OnlineMeetingRecording\.Read\.All/.test(String(scope || ''));
    credFixture = { userId: 'u1', orgId: 'o1', accessToken: 'vault-at', refreshToken: 'vault-rt', scope: 'Calendars.ReadWrite OnlineMeetingRecording.Read.All' };
    const sso = { user: { id: 'u1' }, oauthProvider: 'microsoft', accessToken: 'old-at', oauthScope: 'openid Mail.Read Calendars.ReadWrite' };
    const used = await resolveMicrosoftSession(sso, 'u1', { scopeSatisfies: hasTeams });
    assert.strictEqual(used.accessToken, 'vault-at');
    assert.strictEqual(sso.accessToken, 'old-at', 'the login session is left alone');

    const granted = { user: { id: 'u1' }, oauthProvider: 'microsoft', accessToken: 'sso-at', oauthScope: 'OnlineMeetingRecording.Read.All' };
    assert.strictEqual(await resolveMicrosoftSession(granted, 'u1', { scopeSatisfies: hasTeams }), granted);
});

test('Graph shims keep the issuing registration and ignore a disconnected mailbox cached in another SSO session', async () => {
    credFixture = { userId: 'u1', orgId: 'o1', accessToken: 'at', oauthConnectionId: 'secondary' };
    const shim = await resolveMicrosoftSession(googleSession());
    assert.equal(shim.oauthConnectionId, 'secondary');
    const login = { user: { id: 'u1' }, oauthProvider: 'microsoft', microsoftConnector: true, accessToken: 'cached' };
    credFixture = null;
    assert.equal(await resolveMicrosoftSession(login), null);
});

test('OneDrive and Outlook reject the second browser after disconnect without calling Graph', async () => {
    const { microsoftSessionHydration } = require('./microsoftSessionHydration');
    graphCalls.length = 0;
    for (const { router, url } of [
        { router: require('../routes/integrations/oneDrive'), url: '/files' },
        { router: require('../routes/integrations/outlook'), url: '/messages' },
    ]) {
        const session = { user: { id: 'u1' }, oauthProvider: 'microsoft', microsoftIdentityVersion: 2,
            microsoftConnector: true, accessToken: 'cached', refreshToken: 'cached-rt' };
        const app = require('express').Router();
        app.use(microsoftSessionHydration, router);
        const dispatch = require('../testUtils/routeHarness').dispatcher(app);
        const response = await dispatch({ method: 'GET', url, session });
        assert.equal(response.statusCode, 401);
        assert.equal(session.accessToken, undefined);
        assert.equal(session.refreshToken, undefined);
        assert.equal(session.microsoftIdentityVersion, 2);
    }
    assert.deepEqual(graphCalls, []);
});
