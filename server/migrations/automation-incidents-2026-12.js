// @typecheck strict
'use strict';
const { exec } = require('../db');

// A route is local to these two automations. It does not travel in a
// definition, a version, an export or a duplication. The receipt belongs
// to the original journey and expires with the original history.
async function up() {
    await exec(`
        CREATE TABLE IF NOT EXISTS automation_incident_routes (
            source_id TEXT PRIMARY KEY REFERENCES automations(id) ON DELETE CASCADE,
            target_id TEXT NOT NULL REFERENCES automations(id) ON DELETE CASCADE,
            user_id TEXT NOT NULL,
            organization_id TEXT,
            enabled_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
            available_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
            claim_id TEXT,
            CHECK (source_id <> target_id)
        );
        CREATE INDEX IF NOT EXISTS idx_automation_incident_target ON automation_incident_routes(target_id);
        ALTER TABLE automation_runs ADD COLUMN IF NOT EXISTS incident_handled_at TIMESTAMPTZ;
        ALTER TABLE automation_runs ADD COLUMN IF NOT EXISTS incident_deferred_until TIMESTAMPTZ;
        CREATE INDEX IF NOT EXISTS idx_automation_incident_pending
            ON automation_runs (automation_id, finished_at, id)
         WHERE status = 'error' AND mode = 'live' AND is_test IS NOT TRUE AND incident_handled_at IS NULL;
    `);
}

module.exports = { up };
