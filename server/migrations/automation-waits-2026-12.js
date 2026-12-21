// @typecheck strict
// A callback is authenticated with a per-leg bearer token. No plaintext
// credential is kept. The timer sweep only visits the small due index.
/** @param {{ exec?: (sql: string) => Promise<unknown> }} [opts] */
async function up({ exec = sql => require('../db').exec(sql) } = {}) {
    await exec(`
        ALTER TABLE automation_runs ADD COLUMN IF NOT EXISTS callback_token_hash TEXT;
        ALTER TABLE automation_runs ADD COLUMN IF NOT EXISTS wait_retry_at TIMESTAMPTZ;
        CREATE INDEX IF NOT EXISTS automation_due_waits
            ON automation_runs (awaiting_step_expires_at, id)
            WHERE status IN ('awaiting_time', 'awaiting_callback');
    `);
}

module.exports = { up };
