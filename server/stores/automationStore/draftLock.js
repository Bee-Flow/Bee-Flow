// @typecheck strict
const { assertCurrentDraft } = require('../../shared/automation/draftRevision');
const { rowToAutomation } = require('./rowMappers');

/**
 * Compare on the transaction's client before a write, even if the request
 * already checked its own snapshot. Never hold the lock over a remote call.
 * @param {{ query: (sql: string, params?: any[]) => Promise<{ rows: any[] }> }} client
 * @param {string} id
 * @param {string|null|undefined} expectedRevision
 */
async function lockDraft(client, id, expectedRevision) {
    const { rows } = await client.query(
        `SELECT id, user_id, organization_id, project_id, title, description,
                version, definition_json, live_version, is_active, deleted_at
           FROM automations WHERE id = $1 FOR UPDATE`, [id]);
    const locked = rows[0];
    if (expectedRevision != null) {
        assertCurrentDraft(locked?.deleted_at ? null : rowToAutomation(locked), expectedRevision);
    }
    return locked;
}

module.exports = { lockDraft };
