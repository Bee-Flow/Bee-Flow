/**
 * The list GET /api/ai/swarms/available returns (./researchManifest.mts): the shape it always had.
 *
 * Run: cd server && node --test usecases/ai/directChat/research/researchManifest.test.js
 */

'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { RESEARCH_MANIFEST } = require('./researchManifest.mts');

test('one built-in investigation with the old top-level keys and the four phases', () => {
    assert.equal(RESEARCH_MANIFEST.length, 1);
    const [m] = RESEARCH_MANIFEST;
    assert.deepEqual(Object.keys(m).sort(), ['bestFor', 'description', 'icon', 'id', 'name', 'notFor', 'phases']);
    assert.equal(m.id, 'research');
    assert.equal(m.name, 'Investigate');
    assert.deepEqual(m.phases.map((p) => p.id), ['plan', 'research', 'review', 'write']);
    assert.ok(Object.isFrozen(RESEARCH_MANIFEST));
});
