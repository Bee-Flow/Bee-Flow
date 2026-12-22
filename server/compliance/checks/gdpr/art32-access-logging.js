// @typecheck strict
/**
 * GDPR Art. 32 — Access / guardrail logging is active.
 * Looks for a live event for this organisation in the last seven days.
 */

const { guardrails } = require('../lib/logSignals');

module.exports = {
    id: 'GDPR-Art32-access-logging',
    regulation: 'GDPR',
    article: '32',
    severity: 'medium',
    scope: 'global',
    verification: 'automated',
    titleKey: 'compliance.checks.gdpr_art32_log.title',
    descriptionKey: 'compliance.checks.gdpr_art32_log.desc',
    remediationKey: 'compliance.checks.gdpr_art32_log.fix',
    remediationLink: 'admin/monitoring/activity',
    /** @param {string} orgId */
    async evaluate(orgId) {
        const count = await guardrails.recent(orgId, 7);
        if (count === null) {
            return {
                status: 'warn',
                evidence: { logs_readable: false },
                details: 'Recent guardrail activity could not be read for this organisation.',
            };
        }
        const status = count > 0 ? 'pass' : 'warn';
        return {
            status,
            evidence: { events_last_7d: count },
            details: status === 'pass'
                ? `This organisation recorded ${count} live guardrail event(s) in the last 7 days.`
                : 'No live guardrail events in the last 7 days. Check whether any were expected for this organisation.',
        };
    },
};
