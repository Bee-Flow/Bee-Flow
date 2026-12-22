// @typecheck strict
// ISO A.8.11/12. Verify configuration and observed masking or blocking.
const { dlpSignals, WINDOW_DAYS, MIN_TRAFFIC } = require('../lib/dlpSignals');

module.exports = {
    id: 'ISO27001-A.8.12-dlp',
    regulation: 'ISO27001',
    article: 'A.8.12',
    controls: ['A.8.11', 'A.8.12'],
    severity: 'high',
    scope: 'global',
    verification: 'automated',
    titleKey: 'compliance.checks.iso_dlp.title',
    descriptionKey: 'compliance.checks.iso_dlp.desc',
    remediationKey: 'compliance.checks.iso_dlp.fix',
    /**
     * @param {string} orgId
     */
    async evaluate(orgId) {
        const { layersOn, evidence, failed, trafficRead, eventsRead } = await dlpSignals(orgId);
        if (!layersOn) {
            return { status: 'fail', evidence, details: 'No leak-prevention layers are active.' };
        }
        if (layersOn === 1 || evidence.regex_direct_only) {
            return {
                status: 'warn', evidence,
                details: evidence.regex_direct_only ? 'Regex rules only apply in Direct Chat. Check the other channels in use.'
                    : `Only one leak-prevention layer is on (${evidence.regex_guardrails ? 'regex guardrails' : 'PII detection'}). Review the missing layer.`,
            };
        }
        if (failed.length) {
            return {
                status: 'warn', evidence: { ...evidence, unreadable: failed },
                details: `Activity could not be verified. The following counts are unreadable: ${failed.join(', ')}.`,
            };
        }
        if (eventsRead.missing || trafficRead.missing) {
            return { status: 'warn', evidence, details: 'The event or AI usage log is not available. Activity could not be verified.' };
        }
        const { ai_requests: traffic, total_events: events, redacted_events, blocked_events } = evidence;
        if (traffic < MIN_TRAFFIC) {
            return { status: 'warn', evidence, details: `Only ${traffic} AI request(s) in ${WINDOW_DAYS} days. There is too little traffic to judge activity.` };
        }
        if (events === 0) {
            return { status: 'warn', evidence, details: `No masking or blocking recorded across ${traffic} AI requests in ${WINDOW_DAYS} days. Verify the policy with a controlled test.` };
        }
        return {
            status: 'pass', evidence,
            details: `${events} intervention(s) recorded (${redacted_events} masked, ${blocked_events} blocked) across ${traffic} AI requests in ${WINDOW_DAYS} days.`,
        };
    },
};
