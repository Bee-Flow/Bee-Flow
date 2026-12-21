// @typecheck strict
'use strict';

const { requiredSchema: exec } = require('../stores/automationStore/requiredSchema');

async function up() {
    await exec(`CREATE TABLE IF NOT EXISTS automation_webhook_tests (
        webhook_id TEXT PRIMARY KEY REFERENCES automation_webhooks(id) ON DELETE CASCADE,
        id TEXT UNIQUE NOT NULL,
        secret TEXT NOT NULL,
        parent_fingerprint TEXT NOT NULL,
        created_by TEXT NOT NULL,
        draft_revision TEXT NOT NULL,
        expires_at TIMESTAMPTZ NOT NULL
    )`);
    await exec('CREATE INDEX IF NOT EXISTS idx_webhook_test_expiry ON automation_webhook_tests(expires_at)');
}

module.exports = { up };
