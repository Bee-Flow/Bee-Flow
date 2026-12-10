'use strict';

/**
 * An account an identity provider created has no OPAQUE password
 * (auth/opaqueCredentialGuards.js): its OPAQUE record, when it has one, is the
 * encryption PIN, so it never signs in over OPAQUE and never registers a
 * password there (which would also replace the key its own sign-in keeps).
 *
 * Run: cd server && node --test auth/opaqueCredentialGuards.test.js
 */

const { test } = require('node:test');
const assert = require('node:assert/strict');

const { opaquePasswordUsable, refusedForSsoAccount } = require('./opaqueCredentialGuards');

test('only a password account on the OPAQUE scheme signs in over OPAQUE', async () => {
    const record = { opaqueRecord: 'rec', kdfMode: 'opaque_v2' };
    assert.equal(await opaquePasswordUsable('anna', { id: 'anna', provider: 'local', ...record }), true);
    assert.equal(await opaquePasswordUsable('w1', { id: 'w1', provider: 'microsoft', ...record }), false, 'its record is the PIN');
    assert.equal(await opaquePasswordUsable('anna', { id: 'anna', kdfMode: 'legacy_argon2' }), false);
    assert.equal(await opaquePasswordUsable('anna', { id: 'anna', provider: 'local', opaqueRecord: 'rec', kdfMode: 'opaque_v1' }), false, 'v1 is retired');
    assert.equal(await opaquePasswordUsable('nobody', null), false);
});

test('a work account registers no OPAQUE password', () => {
    const res = { code: 0, body: null, status(c) { this.code = c; return this; }, json(b) { this.body = b; return this; } };
    assert.equal(refusedForSsoAccount(res, { provider: 'local' }), false);
    assert.equal(res.code, 0);
    assert.equal(refusedForSsoAccount(res, { provider: 'google' }), true);
    assert.equal(res.code, 409);
    assert.equal(res.body.code, 'sso_account');
});
