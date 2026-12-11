/**
 * A Cowork run as its agent takes its credentials from the credential vault,
 * never from a signed-in browser session, also with AUTOMATION_AUTH_LEGACY=1.
 * An empty vault fails the run with a clear "needs_reauth" instead.
 *
 * The collaborators are handed in (deps.services), as in agentScheduleRun.claim.test.js: no module is mocked.
 *
 * Run: cd server && node --test core/cowork/agentScheduleRun.vaultOnly.test.js
 */

'use strict';

const { test, after } = require('node:test');
const assert = require('node:assert');
const { executeAgentRun } = require('./agentScheduleRun');
const { fakeStore, fakeDeps } = require('./agentScheduleRun.testkit');

const task = { id: 's1', userId: 'u1', agentId: 'a1', title: 'Mail desk', prompt: 'Answer new mail.', conversationId: null, timezone: 'Europe/Amsterdam', repeatInterval: 'daily', nextRunAt: '2026-11-23T07:30:00.000Z' };
const SAVED_ENV = process.env.AUTOMATION_AUTH_LEGACY;
after(() => {
    if (SAVED_ENV === undefined) delete process.env.AUTOMATION_AUTH_LEGACY;
    else process.env.AUTOMATION_AUTH_LEGACY = SAVED_ENV;
});

const browserSession = { user: { id: 'u1', organizationId: 'org1' }, accessToken: 'browser-token', encryptionKey: 'browser-key-material' };

/** Deps whose browser-session lookup records every call, with the given vault answer. */
function depsWith({ vault, failed = [], seen = {} }) {
    const deps = fakeDeps({
        chat: async (agentId, userId, prompt, auth) => {
            seen.auth = auth;
            return { message: 'Done.', conversationId: 'conv-1' };
        },
        onFail: (err) => { failed.push(err); },
        services: { buildUserAuth: async () => vault },
    });
    deps.resolveUserSession = async (userId) => { seen.sessionAsked = (seen.sessionAsked || 0) + 1; return { ...browserSession, user: { ...browserSession.user, id: userId } }; };
    return deps;
}

test('with AUTOMATION_AUTH_LEGACY=1 the run still uses the vault, not the browser session', async () => {
    process.env.AUTOMATION_AUTH_LEGACY = '1';
    const seen = {};
    await executeAgentRun(task, { store: fakeStore(), manual: true }, depsWith({ vault: { accessToken: 'vault-token', userId: 'u1' }, seen }));
    assert.strictEqual(seen.sessionAsked, undefined, 'no browser session is looked up');
    assert.strictEqual(seen.auth.accessToken, 'vault-token');
    assert.strictEqual(seen.auth.encryptionKey, null, 'no key material rides along');
    assert.ok(!JSON.stringify(seen.auth).includes('browser-'), 'nothing of the browser session reaches the run');
});

test('an empty vault fails the run with needs_reauth, also with AUTOMATION_AUTH_LEGACY=1', async () => {
    process.env.AUTOMATION_AUTH_LEGACY = '1';
    const seen = {};
    const failed = [];
    await executeAgentRun(task, { store: fakeStore(), manual: true }, depsWith({ vault: null, failed, seen }));
    assert.strictEqual(seen.auth, undefined, 'the agent never ran');
    assert.strictEqual(seen.sessionAsked, undefined);
    assert.ok(failed.length === 1 && /needs_reauth/.test(failed[0].message), `failed with needs_reauth: ${failed.map((e) => e.message)}`);
});
