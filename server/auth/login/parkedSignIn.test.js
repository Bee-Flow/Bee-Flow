'use strict';

/**
 * GET /auth/user for a password sign-in parked at second-factor enrolment
 * (auth/logi./parkedSignIn.mts): who it is and that it must enrol,
 * nothing more; dropped when the account has a factor it did not enrol, or
 * when it waited too long.
 *
 * Run: cd server && node --test auth/login/parkedSignIn.test.js
 */

const { test } = require('node:test');
const assert = require('node:assert/strict');

const { parkedSignInAnswerer } = require('./parkedSignIn.mts');
const { parkForEnrolment, ENROLMENT_TTL_MS } = require('../secondFactorDuty.mts');

function call(row, session) {
    const answer = parkedSignInAnswerer({ getUser: async () => row, oauthConfigured: async () => false });
    let body;
    return answer({ session }, { json: (b) => { body = b; } }).then((answered) => (answered ? { body } : { next: true }));
}

const parked = () => {
    const session = { isAuthenticated: true, isAdmin: true, user: { id: 'p1', displayName: 'Pat' } };
    parkForEnrolment(session);
    return session;
};

test('a parked sign-in learns who it is and that it must enrol, and nothing else', async () => {
    const out = await call({ id: 'p1', email: 'p@example.com', passwordHash: 'h' }, parked());
    assert.deepEqual(out.body, {
        authenticated: true,
        user: { id: 'p1', displayName: 'Pat', email: 'p@example.com', role: 'user', isAdmin: false, provider: 'local' },
        isOAuthConfigured: false,
        mfaSetupRequired: true,
    });
});

test('a factor this sign-in did not enrol drops it: it is not signed in', async () => {
    const session = parked();
    const out = await call({ id: 'p1', mfa_enabled: true }, session);
    assert.equal(out.next, true);
    assert.equal(session.isAuthenticated, false);
    assert.equal(session.isAdmin, false);
    assert.equal(session.user, undefined);
    assert.equal(session.mfaEnrolment, undefined);
});

test('a parked sign-in that waited too long is dropped; other sessions pass through', async () => {
    const session = parked();
    session.mfaEnrolment.parkedAt = Date.now() - ENROLMENT_TTL_MS - 1;
    assert.equal((await call({ id: 'p1' }, session)).next, true);
    assert.equal(session.mfaEnrolment, undefined);
    assert.equal(session.isAuthenticated, false);
    assert.equal((await call(null, { isAuthenticated: true, user: { id: 'x' } })).next, true);
});
