/**
 * The page size of a read follows the screen cap (STUDIO_APP_MAX_RESULT_ROWS) and
 * a caller's own ceiling, up to the export cap (STUDIO_APP_EXPORT_MAX_ROWS); 0 in
 * either means unlimited. Read fresh on every call.
 *
 * Run: node --test core/dataEngine/queryCompilerCore.limits.test.js
 */

const test = require('node:test');
const assert = require('node:assert');

const { clampLimit } = require('./queryCompilerCore');

/** Run `fn` with these settings, then put the old ones back. */
function withEnv(vars, fn) {
    const old = {};
    for (const k of Object.keys(vars)) { old[k] = process.env[k]; process.env[k] = vars[k]; }
    try { return fn(); } finally {
        for (const k of Object.keys(vars)) { if (old[k] === undefined) delete process.env[k]; else process.env[k] = old[k]; }
    }
}

const NONE = { STUDIO_APP_MAX_RESULT_ROWS: '', STUDIO_APP_EXPORT_MAX_ROWS: '' };

test('a screen read pages up to 10000 rows by default', () => {
    withEnv(NONE, () => {
        assert.strictEqual(clampLimit(50_000), 10_000);
        assert.strictEqual(clampLimit(5000), 5000);
        assert.strictEqual(clampLimit(undefined), 50);
    });
});

test('a caller ceiling goes below the screen cap, or above it up to the export cap', () => {
    withEnv(NONE, () => {
        assert.strictEqual(clampLimit(900, 200), 200, 'an AI tool keeps its lower cap');
        assert.strictEqual(clampLimit(60_000, 100_000), 60_000, 'an export reads past the screen cap');
        assert.strictEqual(clampLimit(500_000, 1_000_000), 100_000, 'no caller passes the export cap');
    });
});

test('the screen cap follows its setting, and 0 is unlimited', () => {
    withEnv({ ...NONE, STUDIO_APP_MAX_RESULT_ROWS: '300' }, () => assert.strictEqual(clampLimit(5000), 300));
    withEnv({ ...NONE, STUDIO_APP_MAX_RESULT_ROWS: '0' }, () => {
        assert.strictEqual(clampLimit(2_000_000), 2_000_000);
        assert.strictEqual(clampLimit(undefined), 50, 'no limit asked is still the default page');
    });
});

test('the export cap follows its setting, and 0 is unlimited', () => {
    withEnv({ ...NONE, STUDIO_APP_EXPORT_MAX_ROWS: '20000' }, () => assert.strictEqual(clampLimit(50_000, 50_000), 20_000));
    withEnv({ ...NONE, STUDIO_APP_EXPORT_MAX_ROWS: '0' }, () => assert.strictEqual(clampLimit(3_000_000, Number.MAX_SAFE_INTEGER), 3_000_000));
});
