// @typecheck strict
'use strict';
const { exec } = require('../db');

// Existing rows have no recovery receipt. Never infer one from log data.
async function up() {
    await exec(`ALTER TABLE automation_runs
        ADD COLUMN IF NOT EXISTS queue_input TEXT,
        ADD COLUMN IF NOT EXISTS queue_attempt INTEGER NOT NULL DEFAULT 0,
        ADD COLUMN IF NOT EXISTS queue_marker TEXT`);
    await exec(`CREATE INDEX IF NOT EXISTS idx_automation_runs_recovery
        ON automation_runs (COALESCE(last_heartbeat_at, started_at), id)
        WHERE status = 'queued' AND queue_input IS NOT NULL`);
}
module.exports = { up };
