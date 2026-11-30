'use strict';

/**
 * A password sign-in that must still enrol a second factor is not signed in
 * (auth/establishSession.js + auth/secondFactorDuty.mts): the session holds
 * the parked user and no route sees one until a factor exists. Every other
 * sign-in method is untouched.
 *
 * The duty reads the account and the flags through its init() seam.
 *
 * Run: cd server && node --test auth/establishSession.enrolment.test.js
 */

const test = require('node:test');
const assert = require('node:assert');

const rows = new Map();
const config = {};
const duty = require('./secondFactorDuty.mts');
duty.initSecondFactorDuty({
    getUser: async (id) => rows.get(id) || null,
    readFlags: async () => ({ platformRequired: config.require_mfa_for_password_accounts !== false, orgRequired: false }),
});
test.after(() => duty.initSecondFactorDuty(null));

const { establishSession } = require('./establishSession');

function makeReq() {
    const req = {};
    const attach = (data) => {
        req.session = Object.assign({
            regenerate(cb) { attach({}); setImmediate(() => cb(null)); },
            save(cb) { setImmediate(() => cb(null)); },
        }, data);
    };
    attach({});
    return req;
}

test.beforeEach(() => { rows.clear(); for (const k of Object.keys(config)) delete config[k]; });

test('a password sign-in without a second factor is parked, not signed in', async () => {
    rows.set('p1', { id: 'p1', passwordHash: 'h', organizationId: 'o1' });
    const req = makeReq();
    await establishSession(req, { user: { id: 'p1', displayName: 'P' }, extra: { encryptionKey: 'k' }, audit: { method: 'password' } });
    assert.strictEqual(req.session.isAuthenticated, false);
    assert.strictEqual(req.session.user, undefined, 'no route sees a user');
    assert.deepStrictEqual(req.session.mfaEnrolment.user, { id: 'p1', displayName: 'P' });
    assert.strictEqual(req.session.encryptionKey, 'k');
});

test('the same holds for OPAQUE and signup, and for a work account with a password whatever the flags', async () => {
    config.require_mfa_for_password_accounts = false;
    rows.set('w1', { id: 'w1', provider: 'microsoft', passwordHash: 'h' });
    for (const method of ['password', 'opaque', 'signup']) {
        const req = makeReq();
        await establishSession(req, { user: { id: 'w1' }, audit: { method } });
        assert.strictEqual(req.session.isAuthenticated, false, method);
    }
});

test('an enrolled account, a flag that is off, and other sign-in methods are signed in as before', async () => {
    rows.set('e1', { id: 'e1', passwordHash: 'h', mfa_enabled: true });
    const enrolled = makeReq();
    await establishSession(enrolled, { user: { id: 'e1' }, audit: { method: 'password' } });
    assert.strictEqual(enrolled.session.isAuthenticated, true);

    rows.set('s1', { id: 's1', provider: 'microsoft' });
    const sso = makeReq();
    await establishSession(sso, { user: { id: 's1' }, audit: { method: 'oauth:microsoft' } });
    assert.strictEqual(sso.session.isAuthenticated, true);

    config.require_mfa_for_password_accounts = false;
    rows.set('l1', { id: 'l1', passwordHash: 'h' });
    const off = makeReq();
    await establishSession(off, { user: { id: 'l1' }, audit: { method: 'password' } });
    assert.strictEqual(off.session.isAuthenticated, true);
    assert.strictEqual(off.session.mfaEnrolment, undefined);
});
