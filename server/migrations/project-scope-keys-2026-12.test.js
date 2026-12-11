'use strict';

// The work itself (which projects, which key) is tested on a real Postgres in security/scopeKeys.pg.test.js; this is
// the entry the boot ladder calls: what it reports, and that an incomplete run asks to be run again.

const { test } = require('node:test');
const assert = require('node:assert/strict');

const { up } = require('./project-scope-keys-2026-12');

test('reports what it stored', async () => {
    const scopeKeys = { migrateDerivedProjectKeys: async () => ({ stored: 4, failed: 0 }) };
    assert.deepEqual(await up({ scopeKeys }), { stored: 4, failed: 0 });
});

test('a project whose key could not be stored fails the entry, so the next start runs it again', async () => {
    const scopeKeys = { migrateDerivedProjectKeys: async () => ({ stored: 4, failed: 1 }) };
    await assert.rejects(() => up({ scopeKeys }), /1 project key\(s\) could not be stored \(4 stored\)/);
});
