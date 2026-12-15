'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');

// Isolate the store's real init memo and the SQLSTATE handling of runDdl.
// Only the delivery migrations under test communicate with this fake.
let block = '';
let attempts = 0;
const db = require.resolve('../../db');
require.cache[db] = {
    id: db, filename: db, loaded: true,
    exports: { getOne: async () => ({ missing: false }), exec: async sql => {
        if (block && sql.includes(block)) {
            attempts++;
            throw Object.assign(new Error('fixture lock timeout'), { code: '55P03' });
        }
    } },
};
const { MIGRATIONS, initDB } = require('./core');
const { _resetAllForTests } = require('../lib/storeInit');

const critical = new Map([
    ['approvals-deliveries-2026-08', 'last_polled_at'],
    ['automation-form-delivery-2026-12', 'automation_form_receipts'],
    ['automation-webhook-run-2026-12', 'run_id'],
    ['automation-run-step-skip-2026-12', 'skipped_reason'],
    ['automation-event-deliveries-2026-12', 'automation_event_receipts'],
]);
for (const name of MIGRATIONS) {
    if (critical.has(name)) continue;
    const id = require.resolve('../../migrations/' + name);
    require.cache[id] = { id, filename: id, loaded: true, exports: { up: async () => {} } };
}

for (const [name, column] of critical) {
    test(name + ' must finish before the store accepts work and is retried after a lock timeout', async () => {
        _resetAllForTests();
        assert.ok(MIGRATIONS.includes(name));
        block = column;
        attempts = 0;
        const first = initDB();
        assert.equal(initDB(), first);
        await assert.rejects(first, new RegExp(name));
        assert.equal(attempts, 1);
        block = '';
        const retry = initDB();
        assert.notEqual(retry, first);
        await retry;
        assert.equal(initDB(), retry);
    });
}
