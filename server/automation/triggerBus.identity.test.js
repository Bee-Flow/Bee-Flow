// @typecheck strict
'use strict';

const { test, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const { loadSession, _setDepsForTests } = require('./triggerBus');
const { resolveUserSession } = require('../core/automationRunner/sessionResolution');
const userStore = require('../stores/userStore');
const auth = require('../auth/automationAuth');
const integrations = require('../core/integrations/enabledIntegrations');
const { pool } = require('../db');
const previous = process.env.AUTOMATION_AUTH_LEGACY;
afterEach(() => {
    _setDepsForTests();
    if (previous === undefined) delete process.env.AUTOMATION_AUTH_LEGACY;
    else process.env.AUTOMATION_AUTH_LEGACY = previous;
});

/** @param {import('node:test').TestContext} t */
function identityFixture(t) {
    process.env.AUTOMATION_AUTH_LEGACY = '0';
    const member = { id: 'offline', provider: 'local', organizationId: 'one', role: 'user', status: 'active', appPassword: { encrypted: 'fixture' } };
    const account = t.mock.method(userStore, 'getUser', async () => member);
    const vault = t.mock.method(auth, 'buildUserAuth', async () => null);
    // A warm login is available even when legacy auth must ignore it.
    const sess = { accessToken: 'fixture', oauthProvider: 'microsoft' };
    const legacy = t.mock.method(pool, 'query', async () => ({ rows: [{ sess }] }));
    t.mock.method(integrations, 'resolveEnabledIntegrations', async () => ['nextcloud-notifications']);
    return { member, account, vault, legacy };
}

test('an app password permits a headless Nextcloud identity without copying encrypted credentials or borrowing a login', async t => {
    const { member, legacy } = identityFixture(t);
    const poll = await loadSession(member.id);
    assert.equal(poll?._source, 'app-password');
    assert.equal(poll?.user?.id, member.id);
    assert.equal(poll?.user?.organizationId, member.organizationId);
    const job = await resolveUserSession(member.id);
    assert.equal(job?.user?.id, member.id);
    assert.equal(job?.user?.organizationId, member.organizationId);
    for (const session of [poll, job]) {
        assert.ok(session);
        assert.doesNotMatch(JSON.stringify(session), /appPassword|encrypted|fixture/);
        assert.ok(!session.accessToken);
        assert.deepEqual(session.automationProviders, {});
    }
    assert.equal(legacy.mock.callCount(), 0);
});

test('revocation, suspension and missing accounts do not create a password session', async t => {
    const { member, account, legacy } = identityFixture(t);
    for (const row of [{ ...member, appPassword: null }, { ...member, status: 'suspended' }, null]) {
        account.mock.mockImplementation(async () => row);
        assert.equal(await loadSession(member.id), null);
        assert.equal(await resolveUserSession(member.id), null);
    }
    assert.equal(legacy.mock.callCount(), 0);
});

test('connector and OAuth retain priority and app credentials do not overwrite a legacy provider session', async t => {
    const { member, account, vault, legacy } = identityFixture(t);
    process.env.AUTOMATION_AUTH_LEGACY = '1';
    account.mock.mockImplementation(async () => ({ ...member, provider: 'nextcloud_connector', nc_uid: 'nc-1' }));
    assert.equal((await loadSession(member.id))?._source, 'connector');
    assert.equal((await resolveUserSession(member.id))?.connectorNcUid, 'nc-1');
    vault.mock.mockImplementation(async () => ({
        userId: member.id, accessToken: 'fixture', oauthProvider: 'google',
        refreshToken: null, expiresAt: null, oauthScope: null, automationProviders: {},
    }));
    const hybrid = await loadSession(member.id);
    assert.equal(hybrid?._source, 'vault');
    assert.equal(hybrid?.connectorNcUid, 'nc-1');
    assert.equal((await resolveUserSession(member.id))?.oauthProvider, 'google');
    assert.equal(legacy.mock.callCount(), 0);
    account.mock.mockImplementation(async () => member);
    vault.mock.mockImplementation(async () => null);
    assert.equal((await loadSession(member.id))?._source, 'session');
    assert.equal((await resolveUserSession(member.id))?.oauthProvider, 'microsoft');
});

test('Microsoft sessions keep the issuing registration and grant through Studio, automation and trigger dispatch', async t => {
    const { member, vault } = identityFixture(t);
    vault.mock.mockImplementation(async () => ({
        userId: member.id, accessToken: 'fixture', oauthProvider: 'microsoft', oauthConnectionId: 'secondary',
        refreshToken: null, expiresAt: null, oauthScope: 'Mail.Read', automationProviders: {},
    }));
    const { defaultBuildUserSession } = require('../appStudio/connectors/session');
    for (const session of [await loadSession(member.id), await resolveUserSession(member.id), await defaultBuildUserSession(member.id)]) {
        assert.ok(session);
        assert.equal(Reflect.get(session, 'oauthConnectionId'), 'secondary');
        assert.equal(Reflect.get(session, 'oauthScope'), 'Mail.Read');
    }
});
