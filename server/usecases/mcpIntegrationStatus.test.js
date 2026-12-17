'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { getStatus } = require('./mcpIntegrationStatus.mts');
const { oauthDeps } = require('../integrations/nmbrsOAuth.mts');

function setup(t, mode) {
    const values = new Set();
    const marker = 'private-example';
    const calls = [];
    t.mock.method(oauthDeps, 'configStore', () => ({
        getSecret: async key => {
            calls.push(key);
            assert.ok(key.endsWith('_user_self'));
            if (key === 'nmbrs_api_mode_user_self') return mode;
            return values.has(key.replace(/^nmbrs_|_user_self$/g, '')) ? marker : null;
        },
    }));
    t.mock.method(oauthDeps, 'credentials', () => assert.fail('No access to token material'));
    const deps = {
        gate: async id => ({ isAppOn: app => id === 'self' && app === 'nmbrs' }),
        grants: async () => [],
    };
    const read = async (canCall = () => true) => {
        const response = await getStatus('self', { provider: 'nmbrs' }, canCall, deps);
        assert.ok(!JSON.stringify(response).includes(marker));
        return response.integrations[0];
    };
    return { deps, read, values, calls };
}

test('disconnected, active and reauthorization states are local and disclose no credential values', async t => {
    const { read, deps, values } = setup(t, 'rest');
    const initial = await read();
    assert.deepEqual(initial, {
        provider: 'nmbrs', mode: 'rest', enabled: true, available: false, configured: false,
        connected: false, needsReauth: false, missing: ['subscriptionKey', 'oauthClient', 'authorization'],
    });
    for (const key of ['client_id', 'client_secret', 'subscription_key']) values.add(key);
    deps.grants = async id => {
        assert.equal(id, 'self');
        return [{ provider: 'other', status: 'active' }, { provider: 'nmbrs', status: 'needs_reauth' }];
    };
    assert.deepEqual(await read(), {
        ...initial, configured: true, needsReauth: true, missing: ['reauthorization'],
    });
    deps.grants = async () => [{ provider: 'nmbrs', status: 'active' }];
    const ready = await read(name => name === 'nmbrs_list_company_wage_components');
    assert.deepEqual(ready, { ...initial, configured: true, connected: true, available: true, missing: [] });
    assert.deepEqual(await read(() => false), { ...ready, available: false, missing: ['toolAccess'] });
});

test('SOAP requires all local settings even if an old OAuth grant is active', async t => {
    const { read, deps, values } = setup(t, 'soap');
    deps.grants = async () => [{ provider: 'nmbrs', status: 'active' }];
    values.add('subdomain');
    values.add('token');
    const incomplete = await read();
    assert.equal(incomplete.available, false);
    assert.deepEqual(incomplete.missing, ['email']);
    values.add('email');
    assert.equal((await read()).available, true);
});

test('disabled apps, bad input and store errors never expose setup or accept user overrides', async t => {
    const { deps, calls } = setup(t, 'rest');
    let reads = 0;
    deps.grants = async () => { reads++; throw new Error('private-example'); };
    const run = (id, args) => getStatus(id, args, () => true, deps);
    assert.deepEqual(await run('disabled', {}), {
        integrations: [{ provider: 'nmbrs', enabled: false, available: false, missing: ['enableIntegration'] }],
    });
    for (const args of [{ provider: '__proto__' }, { provider: 'unknown' }, { userId: 'other' }]) {
        assert.ok((await run('self', args)).error);
    }
    assert.equal(reads, 0);
    assert.deepEqual(await run('self', {}), { error: 'Integration status could not be determined.' });
    assert.deepEqual(calls, []);
});
