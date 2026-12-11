/**
 * Unattended runs build their own session: from the credential vault, the
 * connector identity, or a bare shim. They never take over a signed-in
 * browser session from `user_sessions`, whatever AUTOMATION_AUTH_LEGACY says:
 * that row carries the person's tokens and key material for their own tab only.
 *
 * Each resolver gets a user whose vault has nothing and who has a live browser
 * session in the table, and must come back without that session's contents.
 *
 * Run: cd server && node --require ./testUtils/registerFeatures.js --test core/unattendedSessions.pg.test.js
 */

'use strict';

process.env.NODE_ENV = 'test';

const assert = require('node:assert/strict');
const { test, describe, before, after, beforeEach } = require('node:test');
const { usePglitePool } = require('../testUtils/pglitePool');
const { makeSwaps } = require('../testUtils/swaps');

const { pg, close } = usePglitePool();
const { swap, restore } = makeSwaps();

const userStore = require('../stores/userStore');
const automationAuth = require('../auth/automationAuth');
const enabledIntegrations = require('./integrations/enabledIntegrations');
const webpageStore = require('../stores/webpageStore');

const BROWSER_TOKEN = 'browser-session-access-token';
const BROWSER_KEY = 'browser-session-key-material';
const SAVED_ENV = process.env.AUTOMATION_AUTH_LEGACY;

before(async () => {
    await pg.exec(`CREATE TABLE IF NOT EXISTS user_sessions (
        sid varchar NOT NULL PRIMARY KEY, sess json NOT NULL, expire timestamp(6) NOT NULL)`);
    await pg.query(
        `INSERT INTO user_sessions (sid, sess, expire) VALUES ($1, $2, NOW() + INTERVAL '1 day')`,
        ['sid-1', JSON.stringify({
            user: { id: 'u1', email: 'u1@example.test', organizationId: 'org1' },
            accessToken: BROWSER_TOKEN, refreshToken: 'browser-refresh', oauthProvider: 'google',
            encryptionKey: BROWSER_KEY, automationProviders: { google: { accessToken: BROWSER_TOKEN } },
        })],
    );
    swap(userStore, 'getUser', async (id) => ({ id, email: `${id}@example.test`, organizationId: 'org1', role: 'user', provider: 'google' }));
    swap(automationAuth, 'buildUserAuth', async () => null);
    swap(enabledIntegrations, 'resolveEnabledIntegrations', async () => ['gmail']);
    swap(webpageStore, 'getWebpageRaw', async (id) => (id === 'w1' ? { id: 'w1', userId: 'u1' } : null));
    swap(webpageStore, 'getBridgeGrants', async () => ({}));
});

after(async () => {
    restore();
    if (SAVED_ENV === undefined) delete process.env.AUTOMATION_AUTH_LEGACY;
    else process.env.AUTOMATION_AUTH_LEGACY = SAVED_ENV;
    await close();
});

/** @param {unknown} session */
function assertNotBorrowed(session, where) {
    const text = JSON.stringify(session ?? null);
    assert.ok(!text.includes(BROWSER_TOKEN), `${where}: the browser session's token is not used`);
    assert.ok(!text.includes(BROWSER_KEY), `${where}: the browser session's key material is not used`);
}

for (const legacy of [undefined, '1']) {
    const label = legacy === undefined ? 'by default' : `with AUTOMATION_AUTH_LEGACY=${legacy}`;

    describe(label, () => {
    beforeEach(() => {
        if (legacy === undefined) delete process.env.AUTOMATION_AUTH_LEGACY;
        else process.env.AUTOMATION_AUTH_LEGACY = legacy;
    });

    test(`automation runs build their session without a browser session (${label})`, async () => {
        const { resolveUserSession } = require('./automationRunner/sessionResolution');
        assertNotBorrowed(await resolveUserSession('u1'), 'automation runner');
    });

    test(`a published page acts for its author without the author's browser session (${label})`, async () => {
        const { loadAuthorContext } = require('./webpages/webpageBridgeAuth');
        const ctx = await loadAuthorContext('w1');
        assert.ok(ctx, 'the page is found');
        assertNotBorrowed(ctx.authorSession, 'webpage bridge');
        assert.strictEqual(ctx.authorSession.user.id, 'u1', 'the shim still names the author');
    });

    test(`an App Studio connector builds its session without a browser session (${label})`, async () => {
        const { defaultBuildUserSession } = require('../appStudio/connectors/session');
        const session = await defaultBuildUserSession('u1', 'org1', { include: ['gmail'] });
        assertNotBorrowed(session, 'App Studio connector');
        assert.strictEqual(session.user.id, 'u1');
    });

    test(`a trigger poll finds no credentials instead of a browser session (${label})`, async () => {
        const { loadSession } = require('../automation/triggerBus');
        const session = await loadSession('u1');
        assertNotBorrowed(session, 'trigger bus');
        assert.strictEqual(session, null, 'no vault, no connector: nothing to poll with');
    });
    });
}
