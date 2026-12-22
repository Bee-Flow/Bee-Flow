// @typecheck strict
/**
 * Local log evidence for GDPR, ISO and the AI Act. A quiet organisation
 * cannot use another organisation's activity to establish its own coverage.
 * Share the two retention queries only for the lifetime of a single run.
 */
const { getOne } = require('../../../db');
const { LEDGER_ORG_SQL } = require('../../../stores/integrationLocationSql');
const { isMissingTable } = require('../../../utils/isMissingTable');
const { readForRun } = require('../../lib/runReads.mts');

/**
 * @param {string} source
 * @param {string} stamp
 * @param {string} scope
 * @param {string} [filter] applies to the recent activity count only
 */
function ledger(source, stamp, scope, filter = '') {
    /** @param {string} orgId */
    async function readAge(orgId) {
        try {
            const row = await getOne(`SELECT EXTRACT(EPOCH FROM (NOW() - MIN(${stamp}))) / 86400 AS age
                FROM ${source} WHERE ${scope}`, [orgId]);
            return { age: row?.age == null ? null : Math.floor(Number(row.age)) };
        } catch (error) {
            if (isMissingTable(error)) return { age: null };
            const code = /** @type {{code?: string}} */ (error)?.code;
            return { age: null, failed: code && /^[0-9A-Z]{5}$/.test(code) ? code : 'unknown' };
        }
    }

    return {
        /** @param {string} orgId */
        oldest: (orgId) => readForRun(orgId, readAge),
        /** @param {string} orgId
         * @param {7 | 30} days */
        async recent(orgId, days) {
            try {
                const row = await getOne(`SELECT COUNT(*)::int AS c FROM ${source}
                    WHERE ${scope} AND ${stamp} >= NOW() - INTERVAL '${days} days' ${filter}`, [orgId]);
                return row?.c ?? 0;
            } catch {
                return null;
            }
        },
    };
}

// Match DLP attribution. An explicit organisation wins, then the owner
// of an unlabelled row. Only the default bucket owns unresolved activity.
// Test runs say nothing about the live ledger.
const guardrails = ledger(
    'guardrail_events t LEFT JOIN users u ON u.id = t.user_id', 't.timestamp',
    `t.is_dry_run = false AND (t.organization_id = $1 OR (
        (t.organization_id IS NULL OR t.organization_id = '')
        AND COALESCE(NULLIF(u."organizationId", ''), 'default') = $1))`,
);
const integrations = ledger('integration_activity_log', 'timestamp', LEDGER_ORG_SQL);
const authentication = ledger('access_audit_log', 'created_at', LEDGER_ORG_SQL,
    "AND action IN ('login_succeeded', 'login_failed', 'login_blocked')");

module.exports = { authentication, guardrails, integrations };
