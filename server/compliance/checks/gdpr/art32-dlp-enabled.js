// @typecheck strict
// Art. 32. Check the baseline policy separately from the evidence of use.
const { dlpSignals, MIN_TRAFFIC } = require('../lib/dlpSignals');

module.exports = {
    id: 'GDPR-Art32-dlp-enabled',
    regulation: 'GDPR',
    article: '32',
    // Also ISO 27001 evidence (control A.8.12) — counts once per framework.
    frameworks: [{ regulation: 'ISO27001', ref: 'A.8.12' }],
    severity: 'high',
    scope: 'global',
    verification: 'automated',
    titleKey: 'compliance.checks.gdpr_art32_dlp.title',
    descriptionKey: 'compliance.checks.gdpr_art32_dlp.desc',
    remediationKey: 'compliance.checks.gdpr_art32_dlp.fix',
    /** @param {string} orgId */
    async evaluate(orgId) {
        const { layersOn, evidence, failed, trafficRead } = await dlpSignals(orgId);
        if (!layersOn) return { status: 'fail', evidence, details: 'No DLP protection active. Review safeguards for sensitive input.' };
        if (layersOn === 1) {
            const missing = evidence.regex_guardrails ? 'PII detection' : 'a regex collection with at least one active rule';
            return { status: 'warn', evidence, details: `DLP is partially enabled. Review the need for ${missing}.` };
        }
        const base = 'Regex guardrails and PII detection are both enabled.';
        const notes = [];
        if (evidence.regex_direct_only) notes.push('Regex rules only apply in Direct Chat.');
        if (failed.length || evidence.guardrail_table_missing || trafficRead.missing) {
            notes.push('Activity could not be verified because the event or usage counts are unavailable.');
        } else if (evidence.total_events === 0 && evidence.ai_requests >= MIN_TRAFFIC) {
            notes.push(`In 30 days no guardrail events fired to mask or block data across ${evidence.ai_requests} AI requests. Verify the policy with a controlled test.`);
        }
        if (evidence.total_events >= MIN_TRAFFIC && evidence.blocked_events >= evidence.total_events / 2) {
            const ratio = Math.round(evidence.blocked_events * 100 / evidence.total_events);
            notes.push(`${ratio}% of recorded interventions were blocks. Check for unintended interruptions.`);
        }
        return { status: notes.length ? 'warn' : 'pass', evidence, details: [base, ...notes].join(' ') };
    },
};
