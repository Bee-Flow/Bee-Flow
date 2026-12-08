'use strict';

/**
 * When a sign-in needs a second factor, and what a session may do before it
 * has one (auth/secondFactorDuty.mts).
 *
 * Run: cd server && node --test auth/secondFactorDuty.test.js
 */

const { test } = require('node:test');
const assert = require('node:assert/strict');

const duty = require('./secondFactorDuty.mts');

const ON = { platformRequired: true, orgRequired: false };
const OFF = { platformRequired: false, orgRequired: false };

test('the exemption follows how this session was signed in, never how the account was made', () => {
    const workAccount = { id: 'u1', provider: 'microsoft', passwordHash: 'h' };
    // A password session of a Microsoft-made account: the duty holds even
    // with every flag off.
    assert.equal(duty.enrolmentRequired(workAccount, { isAdmin: false }, OFF), true);
    assert.equal(duty.enrolmentRequired(workAccount, { isAdmin: false }, ON), true);
    // A session from the identity provider's callback leaves it to that provider.
    assert.equal(duty.isIdpSession({ oauthProvider: 'microsoft' }), true);
    assert.equal(duty.isIdpSession({ oauthProvider: 'microsoft', oauthTokenSource: 'connector' }), false, 'a stored connection is not a sign-in');
    assert.equal(duty.isIdpSession({}), false);
});

test('a password account follows the platform flag or the organisation duty; an enrolled one is done', () => {
    const local = { id: 'u2', provider: 'local', passwordHash: 'h' };
    assert.equal(duty.enrolmentRequired(local, { isAdmin: false }, ON), true);
    assert.equal(duty.enrolmentRequired(local, { isAdmin: false }, { platformRequired: false, orgRequired: true }), true);
    assert.equal(duty.enrolmentRequired(local, { isAdmin: false }, OFF), false);
    assert.equal(duty.enrolmentRequired({ ...local, mfa_enabled: true }, { isAdmin: false }, ON), false);
    assert.equal(duty.enrolmentRequired(null, { isAdmin: true }, ON), true, 'the built-in admin before its row exists');
    assert.equal(duty.enrolmentRequired({ id: 'u3' }, { isAdmin: false }, ON), false, 'nothing to protect without a password');
});

test('a work account signs in with a password only when allowed and with a factor enrolled', () => {
    assert.equal(duty.ssoPasswordSignInRefusal({ provider: 'local', passwordHash: 'h' }), null);
    assert.equal(duty.ssoPasswordSignInRefusal({ provider: 'microsoft', passwordHash: 'h' }), 'password_signin_not_allowed');
    assert.equal(duty.ssoPasswordSignInRefusal({ provider: 'google', passwordHash: 'h', password_signin_allowed: 1 }), 'second_factor_missing');
    assert.equal(duty.ssoPasswordSignInRefusal({ provider: 'microsoft', passwordHash: 'h', password_signin_allowed: true, mfa_enabled: 1 }), null);
    assert.equal(duty.isSsoAccount({ provider: '' }), false);
    assert.equal(duty.isSsoAccount({ provider: null }), false);
    assert.equal(duty.isSsoAccount({ provider: 'nextcloud_connector' }), true);
});

test('only an account the identity provider made is a work account, not a local one a provider was linked to', () => {
    // The connector writes provider onto an existing local account it links
    // (connector/provisioning.js ensureOrgAdminUser); auto_provisioned stays false.
    const linkedLocal = { id: 'founder', provider: 'nextcloud_connector', auto_provisioned: false, passwordHash: 'h' };
    assert.equal(duty.isSsoAccount(linkedLocal), false);
    assert.equal(duty.ssoPasswordSignInRefusal(linkedLocal), null, 'its own password still signs in');
    assert.equal(duty.enrolmentRequired(linkedLocal, { isAdmin: false }, OFF), false, 'no duty beyond the flags of a password account');
    assert.equal(duty.isSsoAccount({ ...linkedLocal, auto_provisioned: 0 }), false);
    assert.equal(duty.isSsoAccount({ ...linkedLocal, auto_provisioned: null }), false);

    const made = { id: 'nc_org_ann', provider: 'nextcloud_connector', auto_provisioned: true, passwordHash: 'h' };
    assert.equal(duty.isSsoAccount(made), true);
    assert.equal(duty.ssoPasswordSignInRefusal(made), 'password_signin_not_allowed');
    assert.equal(duty.isSsoAccount({ provider: 'microsoft', auto_provisioned: 1 }), true);
    assert.equal(duty.isSsoAccount({ provider: 'local', auto_provisioned: true }), false);
});

test('the duty of a new sign-in is read from the stored row and fails closed', async () => {
    const deps = (row, flags = ON) => ({ getUser: async () => row, readFlags: async () => flags });
    assert.equal(await duty.enrolmentDutyForSignIn('u', { isAdmin: false }, deps({ passwordHash: 'h' })), true);
    assert.equal(await duty.enrolmentDutyForSignIn('u', { isAdmin: false }, deps({ passwordHash: 'h', mfa_enabled: true })), false);
    assert.equal(await duty.enrolmentDutyForSignIn('u', { isAdmin: false }, deps({ passwordHash: 'h' }, OFF)), false);
    const broken = { getUser: async () => { throw new Error('db down'); }, readFlags: async () => ON };
    assert.equal(await duty.enrolmentDutyForSignIn('u', { isAdmin: false }, broken), true);
});

test('a parked sign-in has no user on the session until a factor exists', () => {
    const session = { isAuthenticated: true, isAdmin: true, user: { id: 'u1', displayName: 'U' }, encryptionKey: 'k' };
    duty.parkForEnrolment(session, 1000);
    assert.equal(session.isAuthenticated, false);
    assert.equal(session.user, undefined);
    assert.equal(session.isAdmin, false);
    assert.deepEqual(session.mfaEnrolment, { user: { id: 'u1', displayName: 'U' }, isAdmin: true, parkedAt: 1000 });
    assert.ok(duty.parkedEnrolment(session, 1000 + 60_000));
    assert.equal(duty.parkedEnrolment(session, 1000 + duty.ENROLMENT_TTL_MS + 1), null, 'waited too long');

    assert.equal(duty.promoteEnrolledSession(session, 5000), true);
    assert.equal(session.isAuthenticated, true);
    assert.deepEqual(session.user, { id: 'u1', displayName: 'U' });
    assert.equal(session.isAdmin, true);
    assert.equal(session.mfaVerifiedAt, 5000);
    assert.equal(session.mfaEnrolment, undefined);
    assert.equal(session.encryptionKey, 'k', 'what the sign-in derived is kept');
});

// ── The enrolment gate ─────────────────────────────────────────────────────

function gateWith(row, { blocked = false } = {}) {
    const calls = [];
    const gate = duty.createEnrolmentGate({
        requireAuth: (req, res, next) => { calls.push('requireAuth'); next(); },
        getUser: async () => row,
        actAs: (req, user) => { calls.push(`actAs:${user.id}`); },
        isBlocked: () => blocked,
    });
    return { gate, calls };
}

function run(gate, req) {
    return new Promise((resolve) => {
        const res = { statusCode: 200, status(c) { this.statusCode = c; return this; }, json(b) { resolve({ status: this.statusCode, body: b }); } };
        gate(req, res, () => resolve({ status: 'next' }));
    });
}

function parkedSession() {
    const session = { isAuthenticated: true, user: { id: 'u1' } };
    duty.parkForEnrolment(session);
    return session;
}

test('a parked sign-in reaches the enrolment routes as its user, and nothing else', async () => {
    const { gate, calls } = gateWith({ id: 'u1', passwordHash: 'h' });
    const allowed = await run(gate, { session: parkedSession(), originalUrl: '/auth/mfa/setup' });
    assert.equal(allowed.status, 'next');
    assert.deepEqual(calls, ['actAs:u1']);

    const refused = await run(gate, { session: parkedSession(), originalUrl: '/auth/mfa/disable' });
    assert.equal(refused.status, 401);
    assert.ok(!duty.allowedWhileEnrolling({ originalUrl: '/api/chats' }));
    assert.ok(duty.allowedWhileEnrolling({ originalUrl: '/auth/mfa/security-keys/registration/verify?x=1' }));
});

test('a factor the parked sign-in did not enrol itself drops it instead of signing it in', async () => {
    const { gate, calls } = gateWith({ id: 'u1', passwordHash: 'h', mfa_enabled: true });
    const session = parkedSession();
    const out = await run(gate, { session, originalUrl: '/auth/mfa/status' });
    assert.equal(out.status, 401);
    assert.deepEqual(calls, []);
    assert.notEqual(session.isAuthenticated, true);
    assert.equal(session.user, undefined);
    assert.equal(session.mfaEnrolment, undefined);
});

test('a blocked account, or one that waited too long, gets no further', async () => {
    const blocked = gateWith({ id: 'u1' }, { blocked: true });
    assert.equal((await run(blocked.gate, { session: parkedSession(), originalUrl: '/auth/mfa/setup' })).status, 401);

    const late = gateWith({ id: 'u1' });
    const session = parkedSession();
    session.mfaEnrolment.parkedAt = Date.now() - duty.ENROLMENT_TTL_MS - 1;
    const out = await run(late.gate, { session, originalUrl: '/auth/mfa/setup' });
    assert.equal(out.status, 'next');
    assert.deepEqual(late.calls, ['requireAuth'], 'handed to the normal gate, which sees no sign-in');
    assert.equal(session.mfaEnrolment, undefined);
});
