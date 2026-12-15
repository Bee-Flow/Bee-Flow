// @typecheck strict
'use strict';

/**
 * Keep a member's form journey private inside the form audience. An upload
 * is bound to the account and question that supplied it. A submission receipt
 * is independent of the queue lease and survives session expiry for the rest
 * of the 24 h deduplication window. Never store the browser's raw nonce here.
 */
const { requiredSchema: exec } = require('../stores/automationStore/requiredSchema');

async function up() {
    await exec(`
        ALTER TABLE automation_form_sessions ADD COLUMN IF NOT EXISTS visitor_id TEXT;
        ALTER TABLE automation_form_uploads ADD COLUMN IF NOT EXISTS question_hash TEXT;
        CREATE TABLE IF NOT EXISTS automation_form_receipts (
            request_hash TEXT PRIMARY KEY,
            claim_id TEXT,
            proof_hash TEXT,
            session_id TEXT REFERENCES automation_form_sessions(id) ON DELETE SET NULL,
            created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        );
        CREATE INDEX IF NOT EXISTS idx_form_receipts_expiry ON automation_form_receipts(created_at);
        CREATE INDEX IF NOT EXISTS idx_form_receipts_session ON automation_form_receipts(session_id)
            WHERE session_id IS NOT NULL;
    `);
}

module.exports = { up };
