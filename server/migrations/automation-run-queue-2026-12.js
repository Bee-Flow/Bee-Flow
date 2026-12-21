// @typecheck strict
'use strict';
const { exec } = require('../db');

// Counting contenders must stay proportional to work in flight, independent
// of the size of the retained history.
async function up() {
    await exec(`CREATE INDEX IF NOT EXISTS idx_automation_runs_capacity
                   ON automation_runs (automation_id, status, created_at, id)
                WHERE status IN ('queued', 'running') AND mode = 'live' AND is_test IS NOT TRUE`);
}

module.exports = { up };
