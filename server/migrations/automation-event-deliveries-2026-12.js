// @typecheck strict
'use strict';

/**
 * Short-lived encrypted events between provider discovery and run admission.
 * Retiring a subscription invalidates its deliveries, including leased ones.
 * @param {{ exec?: (sql: string) => Promise<unknown> }} [opts]
 */
async function up({ exec = require('../stores/automationStore/requiredSchema').requiredSchema } = {}) {
    await exec(`
        CREATE TABLE IF NOT EXISTS automation_event_deliveries (
            id BIGSERIAL PRIMARY KEY,
            subscription_id TEXT NOT NULL REFERENCES automation_event_subscriptions(id) ON DELETE CASCADE,
            sealed_payload TEXT NOT NULL,
            queued_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
            available_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
            claim_id TEXT,
            attempts INTEGER NOT NULL DEFAULT 0
        );
        CREATE INDEX IF NOT EXISTS idx_automation_delivery_due ON automation_event_deliveries(available_at, id);
        CREATE INDEX IF NOT EXISTS idx_automation_delivery_age ON automation_event_deliveries(queued_at, id);
        CREATE INDEX IF NOT EXISTS idx_automation_delivery_stream ON automation_event_deliveries(subscription_id, id);

        CREATE TABLE IF NOT EXISTS automation_event_receipts (
            subscription_id TEXT NOT NULL REFERENCES automation_event_subscriptions(id) ON DELETE CASCADE,
            fingerprint TEXT NOT NULL,
            received_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
            PRIMARY KEY (subscription_id, fingerprint)
        );
        CREATE INDEX IF NOT EXISTS idx_automation_receipt_age ON automation_event_receipts(received_at);
    `);
}

module.exports = { up };
