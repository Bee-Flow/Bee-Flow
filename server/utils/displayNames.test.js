/**
 * displayNames: instance labels and role-like account names are not names.
 * Run: cd server && node --test utils/displayNames.test.js
 */
const { test } = require('node:test');
const assert = require('node:assert');
const { realOrgName, realPersonName } = require('./displayNames.mts');

test('realOrgName drops instance labels and keeps real names', () => {
    assert.strictEqual(realOrgName('Nextcloud (bee-flow-nc-sandbox)'), '');
    assert.strictEqual(realOrgName('Nextcloud (nc.e380.net)'), '');
    assert.strictEqual(realOrgName('Nextcloud'), '');
    assert.strictEqual(realOrgName('nc.e380.net'), '');
    assert.strictEqual(realOrgName('nc-nextcloud-abc123', 'nc-nextcloud-abc123'), '');
    assert.strictEqual(realOrgName(null), '');
    assert.strictEqual(realOrgName('Acme BV'), 'Acme BV');
    assert.strictEqual(realOrgName('Acme Cloud (nc.acme.nl)'), 'Acme Cloud');
    assert.strictEqual(realOrgName('Acme (HQ)'), 'Acme (HQ)');
});

test('realPersonName drops role-like account names', () => {
    for (const n of ['Admin', ' administrator ', 'ROOT', 'user', 'Test']) assert.strictEqual(realPersonName(n), '');
    assert.strictEqual(realPersonName('Ada Visser'), 'Ada Visser');
    assert.strictEqual(realPersonName('Admin Visser'), 'Admin Visser');
});
