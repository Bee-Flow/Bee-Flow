// @typecheck strict
const { randomUUID } = require('node:crypto');

/**
 * @typedef {{
 *   enabled: boolean, choices: Record<string, boolean>, draft_choices: Record<string, boolean>, revision: string,
 *   scope_revision: string | null, scope_changed_at: Date | null
 * }} ControlsRow
 */

/** @type {ControlsRow} */
const DEFAULT = Object.freeze({ enabled: true, choices: Object.freeze({}), draft_choices: Object.freeze({}), revision: '', scope_revision: null, scope_changed_at: null });

const SELECT = `SELECT enabled, choices, draft_choices, revision, scope_revision, scope_changed_at
                FROM compliance_controls WHERE organization_id = $1`;

/**
 * @param {{
 *   getOne: Function, withTransaction: typeof import('../../db').withTransaction,
 *   initDB: () => Promise<unknown>, addEvidence: Function
 * }} deps
 */
function createControls({ getOne, withTransaction, initDB, addEvidence }) {
    /** @param {string} orgId @returns {Promise<ControlsRow>} */
    async function getControls(orgId) {
        await initDB();
        return await getOne(SELECT, [orgId]) || DEFAULT;
    }

    /**
     * The advisory lock also serializes first writes. The callback validates
     * the revision of the locked row before any change or audit takes effect.
     * @param {string} orgId
     * @param {string|null} actorId
     * @param {(row: ControlsRow) => null | { enabled: boolean, choices: Record<string, boolean>, draftChoices: Record<string, boolean>, changed: Record<string, boolean>, scopeChanged: boolean }} decide
     * @returns {Promise<ControlsRow>}
     */
    async function updateControls(orgId, actorId, decide) {
        await initDB();
        return withTransaction(async client => {
            await client.query("SELECT pg_advisory_xact_lock(hashtext('beeflow:compliance-controls:' || $1))", [orgId]);
            const current = (await client.query(SELECT, [orgId])).rows[0] || DEFAULT;
            const next = decide(current);
            if (!next) return current;
            const revision = randomUUID();
            const { rows } = await client.query(`
                INSERT INTO compliance_controls
                    (organization_id, enabled, choices, draft_choices, revision, scope_revision, scope_changed_at)
                VALUES ($1, $2, $3::jsonb, $4::jsonb, $5, $6, CASE WHEN $7 THEN clock_timestamp() ELSE $8 END)
                ON CONFLICT (organization_id) DO UPDATE SET
                    enabled = EXCLUDED.enabled, choices = EXCLUDED.choices,
                    draft_choices = EXCLUDED.draft_choices, revision = EXCLUDED.revision,
                    scope_revision = EXCLUDED.scope_revision, scope_changed_at = EXCLUDED.scope_changed_at
                RETURNING enabled, choices, draft_choices, revision, scope_revision, scope_changed_at
            `, [orgId, next.enabled, JSON.stringify(next.choices), JSON.stringify(next.draftChoices), revision,
                next.scopeChanged ? revision : current.scope_revision, next.scopeChanged, current.scope_changed_at]);
            const saved = rows[0];
            await addEvidence({
                organization_id: orgId,
                subject_type: 'setting',
                subject_id: 'compliance_controls',
                payload: {
                    action: 'compliance_controls_changed', enabled: saved.enabled, frameworks: next.changed,
                    revision, by: actorId, at: new Date().toISOString(),
                },
            }, client);
            return saved;
        });
    }

    return { getControls, updateControls };
}

module.exports = { createControls };
