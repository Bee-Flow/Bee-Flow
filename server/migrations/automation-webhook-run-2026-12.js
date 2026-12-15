// @typecheck strict
'use strict';

// Delivery and run retention are independent. A left join on the webhook's
// automation hides a missing run immediately, without scanning the delivery
// log when old runs are removed. Existing rows have no correlation.
const { requiredSchema: exec } = require('../stores/automationStore/requiredSchema');

async function up() {
    await exec('ALTER TABLE automation_webhook_deliveries ADD COLUMN IF NOT EXISTS run_id TEXT');
}

module.exports = { up };
