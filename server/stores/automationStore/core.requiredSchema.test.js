'use strict';
const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const { usePglitePool } = require('../../testUtils/pglitePool');
const { ladderPglite } = require('../../testUtils/pgliteTemplate');
const { pg, close } = usePglitePool(ladderPglite());
const { MIGRATIONS, initDB } = require('./core');
const { _resetAllForTests } = require('../lib/storeInit');

after(close);

const critical = new Map([
    ['approvals-deliveries-2026-08', 'ADD COLUMN IF NOT EXISTS last_polled_at TIMESTAMPTZ'],
    ['automation-form-delivery-2026-12', 'automation_form_receipts'],
    ['automation-webhook-run-2026-12', 'ALTER TABLE automation_webhook_deliveries ADD COLUMN IF NOT EXISTS run_id'],
    ['automation-run-step-skip-2026-12', 'ALTER TABLE automation_run_steps ADD COLUMN IF NOT EXISTS skipped_reason'],
    ['automation-event-deliveries-2026-12', 'automation_event_receipts'],
    ['automation-queue-recovery-2026-12', 'ADD COLUMN IF NOT EXISTS queue_input TEXT'],
]);

for (const [name, column] of critical) {
    test(name + ' must finish before the store accepts work and is retried after a lock timeout', async t => {
        // Replay only this store's ladder, as on an upgrade without its new DDL.
        await pg.query("DELETE FROM schema_migrations WHERE name = 'store:AutomationStore'");
        _resetAllForTests();
        assert.ok(MIGRATIONS.includes(name));
        // PGlite has one connection. Raise the lock timeout inside PostgreSQL
        // so the normal migration savepoint and rollback paths run as well.
        let attempts = 0;
        for (const method of ['query', 'exec']) {
            const execute = pg[method].bind(pg);
            t.mock.method(pg, method, (sql, ...rest) => {
                if (sql.includes(column)) attempts++;
                if (attempts === 1 && sql.includes(column)) {
                    return execute(`DO $$ BEGIN RAISE EXCEPTION 'fixture lock timeout' USING ERRCODE = '55P03'; END $$`);
                }
                return execute(sql, ...rest);
            });
        }
        const first = initDB();
        assert.equal(initDB(), first);
        await assert.rejects(first, new RegExp(name));
        assert.equal(attempts, 1);
        const retry = initDB();
        assert.notEqual(retry, first);
        await retry;
        assert.ok(attempts >= 2);
        assert.equal(initDB(), retry);
    });
}
