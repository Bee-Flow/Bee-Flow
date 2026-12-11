/**
 * A Cowork run as its agent hands the agent runtime a session: the runtime offers and runs the integration tools off
 * `userAuth.session` (toolStackAssembly, toolRound/dispatch), so a run without one got no Google tools and no
 * Microsoft tool beyond Outlook's vault fallback.
 *
 * Run: cd server && node --require ./testUtils/registerFeatures.js --test core/cowork/agentScheduleRun.session.test.js
 */

'use strict';

const { test } = require('node:test');
const assert = require('node:assert');
const { executeAgentRun } = require('./agentScheduleRun');
const { fakeStore, fakeDeps } = require('./agentScheduleRun.testkit');

const task = { id: 's1', userId: 'u1', agentId: 'a1', title: 'Mail desk', prompt: 'Answer new mail.', conversationId: null, timezone: 'Europe/Amsterdam' };

test('the run\'s userAuth carries a session-shaped object with the vault credentials and the granted scope', async () => {
    /** @type {any} */
    let auth = null;
    const built = {
        userId: 'u1', oauthProvider: 'google', accessToken: 'g-at', refreshToken: 'g-rt', expiresAt: 123, oauthScope: 'gmail.readonly',
        automationProviders: { google: { accessToken: 'g-at' }, microsoft: { accessToken: 'm-at', scope: 'Mail.ReadWrite' } },
    };
    const deps = fakeDeps({
        organizationId: 'org1',
        chat: async (agentId, userId, prompt, userAuth) => { auth = userAuth; return { message: 'Done.', conversationId: 'c1' }; },
        services: { buildUserAuth: async () => built, orgHasBetaFeature: async () => true },
    });

    await executeAgentRun(task, { store: fakeStore() }, deps);

    assert.ok(auth && auth.session, 'userAuth.session is set');
    assert.deepStrictEqual(auth.session.user, { id: 'u1', organizationId: 'org1' });
    assert.strictEqual(auth.session.oauthProvider, 'google');
    assert.strictEqual(auth.session.accessToken, 'g-at');
    assert.strictEqual(auth.session.refreshToken, 'g-rt');
    assert.strictEqual(auth.session.oauthScope, 'gmail.readonly');
    assert.strictEqual(auth.session.automationProviders, built.automationProviders, 'the second provider rides along for the Microsoft shim');
});
