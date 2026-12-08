// @typecheck
/**
 * The wizard's integration list names only apps the runtime knows: every id is
 * an app of the capability registry, so a planned app actually gates tools.
 *
 * Run: cd server && node --test usecases/agents/wizardIntegrationCatalog.test.js
 */
'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const { INTEGRATION_CATALOG } = require('./wizardIntegrationCatalog');
const capabilityRegistry = require('../../core/entitlements/capabilityRegistry');

test('every wizard integration id is an app of the capability registry', () => {
    const known = new Set(capabilityRegistry.INTEGRATION_CATALOG.map((/** @type {{ id: string }} */ i) => i.id));
    assert.deepEqual(INTEGRATION_CATALOG.map(i => i.id).filter(id => !known.has(id)), []);
});
