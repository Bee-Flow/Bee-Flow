'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { transportOptions } = require('./transport');

const INPUTS = { smtpHost: 'smtp.example.org', smtpPort: 587, smtpUsername: 'user', smtpPassword: 'not-a-secret' };

test('TLS is never narrowed to old cipher suites, with or without useTLS', () => {
  for (const useTLS of [true, false, undefined]) {
    const { tls } = transportOptions({ ...INPUTS, useTLS });
    assert.equal(tls.ciphers, undefined, 'a cipher list overrides Node\'s defaults');
    assert.equal(tls.minVersion, 'TLSv1.2');
    assert.equal(tls.maxVersion, undefined);
    assert.equal(tls.secureProtocol, undefined);
  }
});

test('port 465 is implicit TLS; other ports upgrade with STARTTLS', () => {
  assert.equal(transportOptions({ ...INPUTS, smtpPort: 465 }).secure, true);
  assert.equal(transportOptions(INPUTS).secure, false);
});

test('the credentials go in auth', () => {
  assert.deepEqual(transportOptions(INPUTS).auth, { user: 'user', pass: 'not-a-secret' });
});
