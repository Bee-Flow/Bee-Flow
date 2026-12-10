// @typecheck
/**
 * The server's learning paths hold the same courses, in the same order, as the
 * Learning Center home (generated pathOrder.js), and every course id exists.
 *
 * Run: cd server && node --test learning/learningPaths.test.js
 */

'use strict';

const { test } = require('node:test');
const assert = require('node:assert');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { LEARNING_PATHS, getLearningPath } = require('./learningPaths.mts');
const { COURSES } = require('./courseCatalog');

const CLIENT_ORDER = path.join(__dirname, '../../agent-hub/src/components/onboarding/generated/pathOrder.js');

test('every path matches the generated client order', async () => {
    const { GENERATED_PATH_ORDER } = await import(pathToFileURL(CLIENT_ORDER).href);
    const server = Object.fromEntries(LEARNING_PATHS.map((p) => [p.id, [...p.courseIds]]));
    assert.deepStrictEqual(server, GENERATED_PATH_ORDER);
});

test('every course of a path is a built-in course', () => {
    const known = new Set(COURSES.map((c) => c.id));
    for (const p of LEARNING_PATHS) {
        for (const id of p.courseIds) assert.ok(known.has(id), `${p.id}: ${id}`);
    }
});

test('getLearningPath finds a path by id and answers null otherwise', () => {
    assert.strictEqual(getLearningPath('admin')?.id, 'admin');
    assert.strictEqual(getLearningPath('nope'), null);
    assert.strictEqual(getLearningPath(null), null);
});
