'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { loadBootstrapUserContext } = require('./bootstrapUserContext.mts');

const storeFor = (orgName) => ({
    getUser: async () => ({ language: 'nl', orgRole: 'admin', organizationId: 'org-1' }),
    getOrganization: async () => ({ id: 'org-1', name: orgName, tagline: 'Boekhouding' }),
});

test('a real organisation name reaches the bootstrap context', async () => {
    const ctx = await loadBootstrapUserContext(storeFor('Acme BV'), 'u1');
    assert.strictEqual(ctx.orgName, 'Acme BV');
    assert.strictEqual(ctx.orgTagline, 'Boekhouding');
    assert.strictEqual(ctx.language, 'nl');
});

test('an instance label is left out of the bootstrap context', async () => {
    for (const label of ['Nextcloud (cloud.example.org)', 'Nextcloud', 'cloud.example.org', 'org-1']) {
        const ctx = await loadBootstrapUserContext(storeFor(label), 'u1');
        assert.strictEqual(ctx.orgName, null, label);
    }
});

test('an unknown user gives no context', async () => {
    const ctx = await loadBootstrapUserContext({ getUser: async () => null, getOrganization: async () => null }, 'u1');
    assert.strictEqual(ctx, null);
});
