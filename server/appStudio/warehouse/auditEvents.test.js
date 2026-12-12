'use strict';
// Every warehouse audit event named in the code is in the allow-list: an event outside it makes the
// audit write throw, and the request that triggered it answers 500 after its work is done.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { WAREHOUSE_AUDIT_EVENTS } = require('./audit.mts');

function sources(dir) {
    return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
        const p = path.join(dir, e.name);
        if (e.isDirectory()) return sources(p);
        return /\.(mts|js)$/.test(e.name) && !/\.test\./.test(e.name) ? [p] : [];
    });
}

test('every studio_wh_ event the code emits is an allow-listed audit event', () => {
    const root = path.join(__dirname, '..');
    const used = new Set();
    for (const f of sources(root)) for (const m of fs.readFileSync(f, 'utf8').matchAll(/'(studio_wh_[a-z_]+)'/g)) used.add(m[1]);
    assert.ok(used.has('studio_wh_period_rebuild'));
    const missing = [...used].filter((e) => !WAREHOUSE_AUDIT_EVENTS[e]);
    assert.deepEqual(missing, []);
});
