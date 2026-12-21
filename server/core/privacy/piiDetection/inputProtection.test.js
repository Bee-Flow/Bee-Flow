'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { readInputSettings, hasInputProtection } = require('./inputProtection');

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
