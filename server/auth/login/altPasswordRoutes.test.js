'use strict';

/**
 * The password next to a work account (auth/login/altPasswordRoutes.mts):
 * chosen only when the administrator allowed it, in a session signed in with
 * the identity provider, after two-step verification, with a fresh proof; it
 * is a sign-in credential only and never touches the encryption key slot.
 *
 * Run: cd server && node --test auth/login/altPasswordRoutes.test.js
 */

const { test } = require('node:test');
const assert = require('node:assert/strict');

const { createAltPasswordRouter } = require('./altPasswordRoutes.mts');
const { dispatcher } = require('../../testUtils/routeHarness');

const pass = (req, res, next) => next();

function setup(row, { recent = true, codeOk = true, policyOk = true } = {}) {
    const state = { row: { ...row }, writes: [], audits: [], ended: [] };
    const router = createAltPasswordRouter({
        requireAuth: pass,
        validateBody: pass,
        getUser: async () => state.row,
        updateUser: async (id, updates) => { state.writes.push(updates); Object.assign(state.row, updates); return true; },
        hashPassword: async (p) => `hash(${p})`,
        validatePassword: async () => (policyOk ? { ok: true } : { ok: false, code: 'password_too_short', error: 'Too short' }),
        verifyProof: async () => (codeOk ? { ok: true } : { ok: false, code: 'invalid_code' }),
        hasRecentAuth: () => recent,
        endOtherSessions: async (req, id) => { state.ended.push(id); },
        audit: async (action) => { state.audits.push(action); },
        log: { info() {} },
    });
    const session = (extra = {}) => ({ user: { id: 'w1' }, oauthProvider: 'microsoft', ...extra });
    return { state, dispatch: dispatcher(router, { session }), session };
}

const WORK = {
    id: 'w1', email: 'w@example.com', provider: 'microsoft', password_signin_allowed: 1, mfa_enabled: true, mfa_secret: 's',
    wrappedDEK: 'SSO-WRAPPED', kekSalt: 'SALT', recoveryWrappedDEK: 'RECOVERY',
};

test('the password is set as a credential only: the key slot stays as the provider sign-in keeps it', async () => {
    const { state, dispatch } = setup(WORK);
    const res = await dispatch({ method: 'PUT', url: '/password-signin', body: { password: 'Long-Enough-Pass-1', code: '123456' } });
    assert.equal(res.statusCode, 200, JSON.stringify(res.body));
    assert.deepEqual(state.writes, [{ passwordHash: 'hash(Long-Enough-Pass-1)' }]);
    assert.equal(state.row.wrappedDEK, 'SSO-WRAPPED');
    assert.equal(state.row.kekSalt, 'SALT');
    assert.deepEqual(state.audits, ['user.alt_signin_set']);
    assert.deepEqual(state.ended, ['w1'], 'other sessions end');
    assert.equal(res.body.signInName, 'w@example.com');
});

test('refused without the administrator\'s permission, outside a provider session, or before two-step verification', async () => {
    const cases = [
        [{ ...WORK, password_signin_allowed: 0 }, {}, 'password_signin_not_allowed'],
        [WORK, { oauthProvider: undefined }, 'sso_session_required'],
        [WORK, { oauthTokenSource: 'connector' }, 'sso_session_required'],
        [WORK, { connectorOrgId: 'o1' }, 'interactive_session_required'],
        [{ ...WORK, mfa_enabled: false }, {}, 'second_factor_required'],
        [{ ...WORK, provider: 'local' }, {}, 'not_sso_account'],
    ];
    for (const [row, extra, code] of cases) {
        const { state, dispatch, session } = setup(row);
        const res = await dispatch({ method: 'PUT', url: '/password-signin', body: { password: 'Long-Enough-Pass-1' }, session: session(extra) });
        assert.equal(res.body.code, code, JSON.stringify(extra));
        assert.deepEqual(state.writes, []);
    }
});

test('a fresh proof is needed: a right code, or a sign-in a moment ago', async () => {
    const wrong = setup(WORK, { codeOk: false });
    assert.equal((await wrong.dispatch({ method: 'PUT', url: '/password-signin', body: { password: 'Long-Enough-Pass-1', code: '000000' } })).body.code, 'invalid_code');
    const stale = setup(WORK, { recent: false });
    assert.equal((await stale.dispatch({ method: 'PUT', url: '/password-signin', body: { password: 'Long-Enough-Pass-1' } })).body.code, 'reauth_required');
    const fresh = setup(WORK, { recent: true });
    assert.equal((await fresh.dispatch({ method: 'PUT', url: '/password-signin', body: { password: 'Long-Enough-Pass-1' } })).statusCode, 200);
    const weak = setup(WORK, { policyOk: false });
    assert.equal((await weak.dispatch({ method: 'PUT', url: '/password-signin', body: { password: 'short', code: '1' } })).body.code, 'password_too_short');
    assert.deepEqual(weak.state.writes, []);
});

test('removing it clears the password only, and the status says what the page shows', async () => {
    const { state, dispatch } = setup({ ...WORK, passwordHash: 'h', password_changed_at: '2026-11-01' });
    const status = await dispatch({ method: 'GET', url: '/password-signin' });
    assert.deepEqual(status.body, {
        applies: true, allowed: true, passwordSet: true, setAt: '2026-11-01', secondFactor: true, authenticatorApp: true,
        ssoSession: true, recentSignIn: true, signInName: 'w@example.com',
    });
    const res = await dispatch({ method: 'DELETE', url: '/password-signin' });
    assert.equal(res.statusCode, 200);
    assert.deepEqual(state.writes, [{ passwordHash: null }]);
    assert.equal(state.row.wrappedDEK, 'SSO-WRAPPED');
    assert.deepEqual(state.audits, ['user.alt_signin_removed']);
});
