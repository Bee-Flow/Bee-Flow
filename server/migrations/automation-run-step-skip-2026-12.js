// @typecheck strict
'use strict';

// Stable reason, separate from bindable outputs. No backfill from free text.
// NULL on earlier rows and when a step was executed.
/** @param {{ exec?: (sql: string) => Promise<unknown> }} [opts] */
async function up({ exec = (sql) => require('../db').exec(sql) } = {}) {
    await exec('ALTER TABLE automation_run_steps ADD COLUMN IF NOT EXISTS skipped_reason TEXT');
}

module.exports = { up };
