'use strict';

/**
 * Who may sign in with a password on a work account (auth/admin/passwordSignInAccess.mts):
 * the administrator allows it per person and never types the password; taking
 * the permission or the second factor away takes the password with it.
 *
 * Run: cd server && node --test auth/admin/passwordSignInAccess.test.js
 */

const { test } = require('node:test');
const assert = require('node:assert/strict');

const access = require('./passwordSignInAccess.mts');

const work = { id: 'w', provider: 'microsoft', passwordHash: 'h', password_signin_allowed: 1 };
const local = { id: 'l', provider: 'local', passwordHash: 'h' };

test('an administrator cannot type the password of a work account', () => {
    assert.equal(access.passwordSignInPlan({ password: 'x' }, work, 'Secret-Pass-1').refusal.code, 'sso_account_password');
    assert.equal(access.passwordSignInPlan({ password: 'x' }, local, 'Secret-Pass-1').refusal, null);
    assert.equal(access.passwordSignInPlan({}, work, undefined).refusal, null);
});

test('the permission is a plain true or false, off unless set', () => {
    assert.equal(access.passwordSignInFieldRefusal({}), null);
    assert.equal(access.passwordSignInFieldRefusal({ passwordSignInAllowed: true }), null);
    assert.equal(access.passwordSignInFieldRefusal({ passwordSignInAllowed: 'yes' }).code, 'invalid_password_signin');

    const allow = access.passwordSignInPlan({ passwordSignInAllowed: true }, { ...work, password_signin_allowed: 0, passwordHash: null }, undefined);
    assert.deepEqual(allow.updates, { passwordSignInAllowed: 1 });
    assert.deepEqual(allow.audit, { before: { allowed: false }, after: { allowed: true, passwordRemoved: false } });
    assert.equal(access.passwordSignInPlan({ passwordSignInAllowed: true }, work, undefined).audit, null, 'no change, no audit row');
});

test('taking the permission away removes the password and ends the sessions', () => {
    const plan = access.passwordSignInPlan({ passwordSignInAllowed: false }, work, undefined);
    assert.deepEqual(plan.updates, { passwordSignInAllowed: 0, passwordHash: null });
    assert.equal(plan.removesPassword, true);
    const plain = access.passwordSignInPlan({ passwordSignInAllowed: false }, local, undefined);
    assert.deepEqual(plain.updates, { passwordSignInAllowed: 0 }, 'a password account keeps its password');
});

test('saving an account whose permission was already off takes nothing away and ends no session', () => {
    // The admin form sends the field on every save (a new display name, say): only a change from on to off counts.
    const plan = access.passwordSignInPlan({ displayName: 'New name', passwordSignInAllowed: false }, { ...work, password_signin_allowed: 0 }, undefined);
    assert.deepEqual(plan.updates, { passwordSignInAllowed: 0 });
    assert.equal(plan.removesPassword, false);
    assert.equal(plan.audit, null);
});

test('a work account loses its password with its second factor; a password account does not', () => {
    assert.deepEqual(access.passwordRemovalAfterFactorReset(work), { passwordHash: null });
    assert.deepEqual(access.passwordRemovalAfterFactorReset(local), {});
    assert.deepEqual(access.passwordRemovalAfterFactorReset({ ...work, passwordHash: null }), {});
});

test('a two-factor reset is audited whenever it takes something away, also with no factor enrolled', () => {
    assert.deepEqual(access.factorResetAudit(true, 1, false), { before: { mfa_enabled: true, security_keys: 1 }, after: { mfa_enabled: false, security_keys: 0 } });
    assert.deepEqual(access.factorResetAudit(false, 0, true), {
        before: { mfa_enabled: false, security_keys: 0, password_signin: true }, after: { mfa_enabled: false, security_keys: 0, password_signin: false },
    });
    assert.equal(access.factorResetAudit(false, 0, false), null, 'nothing taken away, no row');
});
