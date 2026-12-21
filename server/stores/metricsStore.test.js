'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { usePglitePool } = require('../testUtils/pglitePool');
const { opsRollup } = require('./metricsStore');

test('operations counts saved waits by status without including completed runs or callback data', async t => {
    const { pg, close } = usePglitePool();
    t.after(close);
    await pg.exec(`
        CREATE TABLE automation_runs(status TEXT, callback_token_hash TEXT);
        CREATE TABLE payg_meter_outbox(delivered_at TIMESTAMPTZ, created_at TIMESTAMPTZ, attempt_count INTEGER);
        INSERT INTO automation_runs(status, callback_token_hash)
        VALUES ('awaiting_callback', 'private'), ('awaiting_callback', null), ('awaiting_time', null),
               ('running', null), ('success', null), ('cancelled', null), ('error', null);
    `);
    const rows = (await opsRollup()).filter(row => row.metric === 'automation_queue_depth');
    assert.deepEqual(rows.sort((a, b) => a.status.localeCompare(b.status)), [
        { metric: 'automation_queue_depth', status: 'awaiting_callback', value: 2 },
        { metric: 'automation_queue_depth', status: 'awaiting_time', value: 1 },
        { metric: 'automation_queue_depth', status: 'running', value: 1 },
    ]);
});
