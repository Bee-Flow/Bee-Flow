'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { readInputSettings, hasInputProtection, inputCategories } = require('./inputProtection');
const { inputPolicy } = require('./inputPolicy.mts');

test('turning off personal detection cannot change an active platform policy', () => {
    const prefs = {
        enabled: true, privacyScanEnabled: false, piiFailureMode: 'fail_open', piiDetectionAction: 'tokenize',
        explicitPiiCategories: true, piiDetectionCategories: [],
    };
    const platform = { piiDetectionEnabled: true, piiDetectionCategories: ['Email'], piiDetectionAction: 'block', piiFailureMode: 'fail_closed' };
    assert.equal(hasInputProtection({}, prefs), false);
    assert.equal(hasInputProtection(platform, prefs), true);
    assert.deepEqual(inputCategories(platform, prefs), ['Email']);
    assert.deepEqual(inputPolicy(platform, false, prefs, null), inputPolicy(platform, false, null, null));
    assert.equal(inputPolicy({}, true, prefs, null).enabled, true);
});

test('only read the AI policy row and never copy provider settings into the input gate', async () => {
    const config = await readInputSettings({
        async getConfig(key) {
            assert.equal(key, 'ai');
            return {
                provider: 'unneeded', apiKey: 'sensitive', piiDetectionEnabled: true, piiFailureMode: 'fail_open',
                piiDetectionCategories: ['Email'], piiDetectionConfidenceThreshold: 0, piiDetectionAction: 'tokenize',
            };
        },
    });
    assert.deepEqual(config, {
        piiDetectionEnabled: true, piiFailureMode: 'fail_open',
        piiDetectionCategories: ['Email'], piiDetectionConfidenceThreshold: 0, piiDetectionAction: 'tokenize',
    });
    await assert.rejects(() => readInputSettings({ async getConfig() { throw new Error('offline'); } }), /offline/);
});

test('only effective categories and actions count as baseline text protection', () => {
    const active = { piiDetectionEnabled: true };
    const legacy = { enabled: true, piiDetectionCategories: [] };
    const empty = { ...legacy, explicitPiiCategories: true };
    assert.equal(hasInputProtection(null, null), false);
    assert.equal(hasInputProtection(active, null), true);
    assert.equal(hasInputProtection(active, { enabled: false }), true);
    assert.equal(hasInputProtection(null, legacy), true);
    assert.equal(hasInputProtection(active, empty), false);
    assert.equal(hasInputProtection(active, { ...empty, dlpEnabled: true }), false);
    assert.equal(hasInputProtection(active, { enabled: true, piiDetectionAction: 'allow' }), false);
    assert.equal(hasInputProtection(active, { enabled: true, piiDetectionAction: 'allow', dlpEnabled: true }), true);
});
