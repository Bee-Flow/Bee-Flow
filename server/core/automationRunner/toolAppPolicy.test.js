// @typecheck strict
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { policyForApp } = require('./toolAppPolicy');

test('per-app automation scanning uses the destination list and leaves other steps on their default', () => {
    const defaults = /** @type {Awaited<ReturnType<typeof import('./safety').resolveAutomationPolicy>>} */ ({
        piiEnabled: true, action: 'tokenize', categories: ['Person'], monitorIntegrations: true,
        shield: { enabled: true, toolPiiPolicy: { external: {
            blockCategories: ['ApiKeyOrSecret'],
            appPolicies: {
                'custom:abc123': { scanEnabled: true, blockCategories: ['Email'] },
                'agent-search': { scanEnabled: false, blockCategories: ['Person'] },
            },
        } } },
    });
    const processor = policyForApp(defaults, 'cint_abc123_lookup', {});
    assert.deepEqual(processor.categories, ['Email', 'ApiKeyOrSecret']);
    assert.equal(processor.action, 'block');
    const search = policyForApp(defaults, 'agent_search', {});
    assert.equal(search.piiEnabled, false);
    assert.equal(search.monitorIntegrations, false);
    assert.equal(policyForApp(defaults, 'cint_xyz123_lookup', {}), defaults);
    assert.equal(defaults.action, 'tokenize');
});
