// @typecheck strict
/**
 * ISO 27001 A.8.15 / A.8.16 — Event logging and monitoring.
 *
 * Three ledgers must be alive: the outbound integration activity log
 * (integration_activity_log), the guardrail event log (guardrail_events), and
 * the authentication log (access_audit_log). For each we measure recent
 * activity (rows in the last 30 days) plus the total age span as supporting
 * evidence. A quiet or empty ledger cannot be distinguished from a young
 * install, so it degrades to warn — never fail — with the observed numbers.
 *
 * Login counts include only successful, rejected and blocked attempts.
 * The span of the access audit ledger also includes administrative changes.
 */
const { authentication, guardrails, integrations } = require('../lib/logSignals');

const ACTIVITY_WINDOW_DAYS = 30;

module.exports = {
    id: 'ISO27001-A.8.15-logging',
    regulation: 'ISO27001',
    article: 'A.8.15',
    controls: ['A.8.15', 'A.8.16'],
    frameworks: [{ regulation: 'NIS2', ref: 'Art. 21(2)(b)' }],
    severity: 'high',
    scope: 'global',
    verification: 'automated',
    titleKey: 'compliance.checks.iso_logging.title',
    descriptionKey: 'compliance.checks.iso_logging.desc',
    remediationKey: 'compliance.checks.iso_logging.fix',
    remediationLink: 'admin/monitoring/activity',
    /** @param {string} orgId */
    async evaluate(orgId) {
        const [integrationRecent, guardrailRecent, authRecent] = await Promise.all([
            integrations.recent(orgId, ACTIVITY_WINDOW_DAYS), guardrails.recent(orgId, ACTIVITY_WINDOW_DAYS),
            authentication.recent(orgId, ACTIVITY_WINDOW_DAYS),
        ]);
        const [integration, guardrail, auth] = await Promise.all([
            integrations.oldest(orgId), guardrails.oldest(orgId), authentication.oldest(orgId),
        ]);
        const [integrationSpan, guardrailSpan, authSpan] = [integration.age, guardrail.age, auth.age];
        const evidence = {
            window_days: ACTIVITY_WINDOW_DAYS,
            integration_recent_events: integrationRecent,
            guardrail_recent_events: guardrailRecent,
            authentication_recent_events: authRecent,
            integration_log_span_days: integrationSpan,
            guardrail_log_span_days: guardrailSpan,
            access_audit_log_span_days: authSpan,
        };

        if ([integrationRecent, guardrailRecent, authRecent].includes(null)) {
            return {
                status: 'warn',
                evidence: { ...evidence, logs_readable: false },
                details: 'Recent activity could not be read for all three security ledgers. Verify access before assessing logging.',
            };
        }

        const integrationActive = (integrationRecent || 0) > 0;
        const guardrailActive = (guardrailRecent || 0) > 0;
        const authActive = (authRecent || 0) > 0;

        if (integrationActive && guardrailActive && authActive) {
            return {
                status: 'pass',
                evidence,
                details: `All three security ledgers are live: ${integrationRecent} integration event(s), ${guardrailRecent} guardrail event(s) and ${authRecent} authentication event(s) in the last ${ACTIVITY_WINDOW_DAYS} days (log spans: ${integrationSpan} / ${guardrailSpan} / ${authSpan} days).`,
            };
        }

        /** @type {string[]} */
        const quiet = [];
        if (!integrationActive) quiet.push('integration activity log');
        if (!guardrailActive) quiet.push('guardrail event log');
        if (!authActive) quiet.push('authentication log');
        // A missing retention read cannot invalidate observed live activity.
        const history = [integration, guardrail, auth];
        const everLogged = quiet.length < history.length || history.some(entry => entry.age != null);
        if (!everLogged && history.some(entry => entry.failed)) {
            return {
                status: 'warn', evidence,
                details: 'No recent activity was recorded. Log history could not be read for every ledger.',
            };
        }
        return {
            status: 'warn',
            evidence,
            details: everLogged
                ? `The ${quiet.join(' and the ')} recorded nothing in the last ${ACTIVITY_WINDOW_DAYS} days. This can be normal when there are no relevant events. Check expected activity before investigating missing records.`
                : 'None of the three security ledgers has recorded any events yet. Expected on a young install; on an active workspace it means event logging is not wired up.',
        };
    },
};
