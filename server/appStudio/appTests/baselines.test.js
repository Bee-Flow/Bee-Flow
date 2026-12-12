'use strict';

/**
 * The baseline of a screen test (appTests/baselines.mts): the verdict of a drawing against the
 * approved one, the cap of the kept text, and what a drawing is made from.
 *
 * Run: cd server && node --require ./testUtils/registerFeatures.js --test appStudio/appTests/baselines.test.js
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const { compareDrawing, overCap, sourceHashOf, snapshotBytesMax } = require('./baselines.mts');

const A = { snapshot: 'line 1\nline 2', stamp: 'r1', defHash: 'd1' };

test('the same text is the same, whatever else changed', () => {
    assert.equal(compareDrawing(A, { ...A, stamp: 'r2', defHash: 'd2' }), 'same');
});

test('another text on the same renderer is the app\'s change: it fails', () => {
    assert.equal(compareDrawing(A, { ...A, snapshot: 'line 1\nline 3' }), 'changed');
});

test('another text on another renderer over the very same app and test data is the platform\'s: it never fails', () => {
    assert.equal(compareDrawing(A, { snapshot: 'other', stamp: 'r2', defHash: 'd1' }), 'platform');
});

test('another renderer and another app (or other test data) cannot be told apart from the app\'s change: it fails', () => {
    assert.equal(compareDrawing(A, { snapshot: 'other', stamp: 'r2', defHash: 'd2' }), 'changed');
});

test('what a drawing is made from is the definition and the test data', () => {
    assert.equal(sourceHashOf({ a: 1, b: 2 }, 'x'), sourceHashOf({ b: 2, a: 1 }, 'x'), 'the order of keys does not matter');
    assert.notEqual(sourceHashOf({ a: 1 }, 'x'), sourceHashOf({ a: 2 }, 'x'));
    assert.notEqual(sourceHashOf({ a: 1 }, 'x'), sourceHashOf({ a: 1 }, 'y'));
});

test('the kept text is capped by STUDIO_APP_TEST_SNAPSHOT_BYTES; 0 is unlimited', () => {
    delete process.env.STUDIO_APP_TEST_SNAPSHOT_BYTES;
    assert.equal(snapshotBytesMax(), 262144);
    assert.equal(overCap('x'.repeat(262145)), 262144);
    assert.equal(overCap('x'.repeat(100)), null);
    process.env.STUDIO_APP_TEST_SNAPSHOT_BYTES = '10';
    assert.equal(overCap('x'.repeat(11)), 10);
    process.env.STUDIO_APP_TEST_SNAPSHOT_BYTES = '0';
    assert.equal(overCap('x'.repeat(10_000_000)), null);
    delete process.env.STUDIO_APP_TEST_SNAPSHOT_BYTES;
});

test('the hash of the approved baselines: null without any, proposals do not count, an approval changes it', () => {
    const { baselinesHashOf } = require('./baselines.mts');
    const draw = (snapshot) => ({ snapshot, stamp: 's', defHash: 'd' });
    assert.equal(baselinesHashOf([]), null);
    assert.equal(baselinesHashOf([{ testId: 't1', revision: 0, approved: null }]), null);
    const one = baselinesHashOf([{ testId: 't1', revision: 1, approved: draw('a') }, { testId: 't2', revision: 0, approved: null }]);
    assert.equal(one, baselinesHashOf([{ testId: 't2', revision: 0, approved: null }, { testId: 't1', revision: 1, approved: draw('a') }]));
    assert.notEqual(one, baselinesHashOf([{ testId: 't1', revision: 2, approved: draw('b') }]));
});
