'use strict';
/**
 * The code pin against the declared components, on its own: no warning without components, a
 * warning without a build, and one when the build was made for other schemas.
 *
 * Run: cd server && node --require ./testUtils/registerFeatures.js --test appStudio/validate/codeComponentChecks.test.js
 */

const { test } = require('node:test');
const assert = require('node:assert/strict');

const { checkCodeBuild } = require('./codeComponentChecks.mts');
const { schemaHash } = require('../code/codeComponents.mts');

const sha = (c) => `sha256:${c.repeat(64)}`;
/** The warning codes `checkCodeBuild` gives for one definition. */
function warningsOf(def) {
    const codes = [];
    checkCodeBuild(def, { pushW: (f) => codes.push(f.code) });
    return codes;
}

test('the build check warns only when components are declared: without a build, or with a build for other schemas', () => {
    const components = { Card: { props: {} } };
    assert.deepEqual(warningsOf({}), [], 'no components, nothing to build');
    assert.deepEqual(warningsOf({ codeComponents: {}, code: { tree: sha('a') } }), []);
    assert.deepEqual(warningsOf({ codeComponents: components }), ['code.not_built']);
    assert.deepEqual(warningsOf({ codeComponents: components, code: { tree: sha('a') } }), ['code.not_built']);
    assert.deepEqual(warningsOf({ codeComponents: components, code: { build: sha('b'), schema: sha('c') } }), ['code.build_stale']);
    assert.deepEqual(warningsOf({ codeComponents: components, code: { build: sha('b'), schema: schemaHash(components) } }), []);
});
