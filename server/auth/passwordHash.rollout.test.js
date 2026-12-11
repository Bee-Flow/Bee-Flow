// @typecheck strict
'use strict';
/**
 * The default of auth/passwordHash.js: without PASSWORD_HASH_ALGORITHM new
 * hashes are argon2id and a verified bcrypt hash is marked for the upgrade a
 * sign-in makes. PASSWORD_HASH_ALGORITHM=bcrypt keeps writing bcrypt exactly as
 * before (cost 10, the built-in admin 12) and upgrades nothing, for an install
 * that must be able to return to a bcrypt-only release.
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const bcrypt = require('bcryptjs');
const argon2 = require('argon2');

delete process.env.PASSWORD_HASH_ALGORITHM;
const passwords = require('./passwordHash');

test('the default write algorithm is argon2id', async () => {
    assert.equal(passwords.writeAlgorithm(), 'argon2id');
    assert.match(await passwords.hash('pw'), /^\$argon2id\$/);
});

test('a verified bcrypt hash is marked for the argon2id upgrade', async () => {
    assert.equal(passwords.needsRehash(await bcrypt.hash('x', 4), 'x'), true);
});

test('bcrypt stays available: a new hash is bcrypt at cost 10, or the cost the caller asks for, and nothing is upgraded', async () => {
    process.env.PASSWORD_HASH_ALGORITHM = 'bcrypt';
    try {
        assert.equal(passwords.writeAlgorithm(), 'bcrypt');
        const h = await passwords.hash('correct horse');
        assert.match(h, /^\$2[ab]\$10\$/);
        assert.equal(await bcrypt.compare('correct horse', h), true);
        assert.match(await passwords.hash('admin pw', { bcryptRounds: 12 }), /^\$2[ab]\$12\$/);
        assert.equal(passwords.needsRehash(await bcrypt.hash('x', 4), 'x'), false);
        assert.equal(passwords.needsRehash(await argon2.hash('x', { type: argon2.argon2id, memoryCost: 8192, timeCost: 1, parallelism: 1 }), 'x'), false);
    } finally {
        delete process.env.PASSWORD_HASH_ALGORITHM;
    }
});

test('both formats verify', async () => {
    const h = await argon2.hash('pw', { type: argon2.argon2id });
    assert.equal(await passwords.verify('pw', h), true);
    assert.equal(await passwords.verify('nope', h), false);
    assert.equal(await passwords.verify('pw', await bcrypt.hash('pw', 4)), true);
});
