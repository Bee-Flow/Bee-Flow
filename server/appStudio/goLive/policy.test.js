'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');

const { defaultPolicy, effectivePolicy, checkAppPolicyChange, readOrgMinimum, saveOrgMinimum, strictest } = require('./policy.mts');

test('the default is off for an app only its owner opens, warn when shared, block on a Solution stage', () => {
    assert.equal(defaultPolicy({ shared: false, managed: false }), 'off');
    assert.equal(defaultPolicy({ shared: true, managed: false }), 'warn');
    assert.equal(defaultPolicy({ shared: true, managed: true }), 'block');
});

test('the organisation raises the minimum and the app can only be stricter', () => {
    assert.deepEqual(effectivePolicy({ shared: true, managed: false }, 'block', null).policy, 'block');
    assert.equal(effectivePolicy({ shared: true, managed: false }, 'block', null).source, 'organisation');
    // An app's own "off" never lowers what the default or the organisation sets.
    assert.equal(effectivePolicy({ shared: true, managed: false }, null, 'off').policy, 'warn');
    assert.equal(effectivePolicy({ shared: true, managed: true }, 'warn', 'off').policy, 'block');
    const own = effectivePolicy({ shared: false, managed: false }, 'warn', 'block');
    assert.deepEqual([own.policy, own.source], ['block', 'app']);
    assert.equal(strictest('nonsense', 'warn'), 'warn');
});

test('the AI cannot change the policy; a person lowering it is reported for the audit', () => {
    const ai = checkAppPolicyChange('block', 'off', 'ai');
    assert.equal(ai.ok, false);
    assert.equal(ai.code, 'golive.policy_person_only');
    assert.equal(checkAppPolicyChange('block', 'off', 'ai').status, 403);
    assert.deepEqual(checkAppPolicyChange('block', 'warn', 'person'), { ok: true, lowered: true, from: 'block', to: 'warn' });
    assert.deepEqual(checkAppPolicyChange('warn', 'block', 'person'), { ok: true, lowered: false, from: 'warn', to: 'block' });
    assert.deepEqual(checkAppPolicyChange('block', null, 'person'), { ok: true, lowered: true, from: 'block', to: null });
    assert.equal(checkAppPolicyChange(null, 'strict', 'person').ok, false);
});

test('the organisation minimum round-trips through the config store', async () => {
    const mem = new Map();
    const config = { getConfig: async (k) => mem.get(k) ?? null, setConfig: async (k, v) => { mem.set(k, v); } };
    assert.equal(await readOrgMinimum('org1', config), null);
    await saveOrgMinimum('org1', 'block', 'admin', config);
    assert.equal(await readOrgMinimum('org1', config), 'block');
    assert.equal(await readOrgMinimum('org2', config), null);
    assert.equal(await readOrgMinimum(null, config), null);
});
