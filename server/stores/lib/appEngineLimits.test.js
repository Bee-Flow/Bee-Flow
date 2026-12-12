/**
 * The App Studio row caps and the statement time-out of each transaction kind are
 * settings with a generous default, and 0 means unlimited for every one of them.
 *
 * Run: node --test stores/lib/appEngineLimits.test.js
 */

const test = require('node:test');
const assert = require('node:assert');

const {
    resultRowCap, exportRowCap, engineRowCap, statementTimeoutMs, isAppTxKind,
} = require('./appEngineLimits.mts');

test('the row caps default to 10000 on screen and 100000 for an export', () => {
    assert.strictEqual(resultRowCap({}), 10_000);
    assert.strictEqual(exportRowCap({}), 100_000);
    // The engine hands back one probe row past the larger cap.
    assert.strictEqual(engineRowCap({}), 100_001);
});

test('a row cap follows its setting, and 0 is unlimited', () => {
    assert.strictEqual(resultRowCap({ STUDIO_APP_MAX_RESULT_ROWS: '250' }), 250);
    assert.strictEqual(exportRowCap({ STUDIO_APP_EXPORT_MAX_ROWS: '9' }), 9);
    assert.strictEqual(resultRowCap({ STUDIO_APP_MAX_RESULT_ROWS: '0' }), Infinity);
    assert.strictEqual(exportRowCap({ STUDIO_APP_EXPORT_MAX_ROWS: '0' }), Infinity);
    assert.strictEqual(engineRowCap({ STUDIO_APP_MAX_RESULT_ROWS: '0' }), Infinity);
    // Garbage keeps the default rather than opening the cap.
    assert.strictEqual(resultRowCap({ STUDIO_APP_MAX_RESULT_ROWS: 'lots' }), 10_000);
    assert.strictEqual(resultRowCap({ STUDIO_APP_MAX_RESULT_ROWS: '-1' }), 10_000);
});

test('each transaction kind has its own statement time-out', () => {
    assert.strictEqual(statementTimeoutMs('read', {}), 30_000);
    assert.strictEqual(statementTimeoutMs('measure', {}), 20_000);
    assert.strictEqual(statementTimeoutMs('preview', {}), 5_000);
    assert.strictEqual(statementTimeoutMs('load', {}), 120_000);
    assert.strictEqual(statementTimeoutMs('write', {}), null, 'a write keeps the pool time-out');
});

test('a time-out follows its setting, and 0 is unlimited', () => {
    const env = {
        STUDIO_APP_READ_STATEMENT_TIMEOUT_MS: '1500',
        STUDIO_MEASURE_STATEMENT_TIMEOUT_MS: '0',
        STUDIO_QUERY_PREVIEW_MS: '700',
        STUDIO_WH_STATEMENT_TIMEOUT_MS: '0',
    };
    assert.strictEqual(statementTimeoutMs('read', env), 1500);
    assert.strictEqual(statementTimeoutMs('measure', env), 0);
    assert.strictEqual(statementTimeoutMs('preview', env), 700);
    assert.strictEqual(statementTimeoutMs('load', env), 0);
});

test('only the five kinds are kinds', () => {
    for (const k of ['read', 'measure', 'preview', 'load', 'write']) assert.ok(isAppTxKind(k), k);
    for (const k of ['', 'READ', 'toString', '__proto__', null, 1]) assert.ok(!isAppTxKind(k), String(k));
});
