// @typecheck strict
// Art. 32(1)(d). Real enforcement activity is a signal, not a coverage percentage.
const { dlpSignals, WINDOW_DAYS, MIN_TRAFFIC, NO_ORG_ORG_ID } = require('../lib/dlpSignals');

const ATTRIBUTION_BASIS = "organization_id on the row, else the organisation of the row's user";
const ATTRIBUTION_BASIS_NO_ORG =
    "organization_id on the row, else the organisation of the row's user; a row that resolves to no organisation belongs to this bucket";

// "the row itself names no organisation". organization_id is NULLABLE on both
// ledgers and '' is the other spelling of empty; written as a bare column
// comparison (not NULLIF(...) IS NULL) so the planner can still use
// idx_usage_org_timestamp / idx_guardrail_org_timestamp.
module.exports = {
    id: 'GDPR-Art32-dlp-efficacy',
    regulation: 'GDPR',
    article: '32',
    severity: 'medium',
    scope: 'global',
    verification: 'automated',
    titleKey: 'compliance.checks.gdpr_art32_eff.title',
    descriptionKey: 'compliance.checks.gdpr_art32_eff.desc',
    remediationKey: 'compliance.checks.gdpr_art32_eff.fix',
    /** @param {string} orgId */
    async evaluate(orgId) {
        const { layersOn, trafficRead, eventsRead, failed } = await dlpSignals(orgId);
        if (!layersOn) {
            return {
                status: 'not_applicable',
                evidence: { dlp_enabled: false },
                details: 'DLP is not enabled — effectiveness cannot be assessed (see the "Data Loss Prevention active" check).',
            };
        }
        const noOrgBucket = orgId === NO_ORG_ORG_ID;
        // What the population is called in the sentences below. The bucket is
        // not "this organisation" — saying so to a single-tenant admin would
        // describe the wrong thing and hide why the numbers are what they are.
        const scopeSuffix = !orgId ? '' : noOrgBucket ? ' for traffic that belongs to no organisation' : ' for this organisation';
        const population = noOrgBucket ? 'traffic that belongs to no organisation' : 'this organisation';

        const traffic = trafficRead.count;
        const events = eventsRead.count;
        const strayTraffic = trafficRead.unattributed;
        const strayEvents = eventsRead.unattributed;

        // Allow-list: counts, flags and one static string. No row, id, name or
        // free text from either ledger reaches the evidence chain (BFSF-441).
        const evidence = {
            window_days: WINDOW_DAYS,
            dlp_enabled: true,
            org_scoped: !!orgId,
            no_org_bucket: noOrgBucket,
            min_traffic: MIN_TRAFFIC,
            ai_requests: traffic,
            guardrail_events: events,
            unattributable_ai_requests: strayTraffic,
            unattributable_guardrail_events: strayEvents,
            attribution: noOrgBucket ? ATTRIBUTION_BASIS_NO_ORG : ATTRIBUTION_BASIS,
        };

        // A count that failed is not a count of zero. Nothing below may run on
        // a null.
        if (failed.length) {
            return {
                status: 'warn',
                evidence: { ...evidence, counts_readable: false },
                details: `DLP is enabled, but effectiveness could not be assessed: ${failed.join(' and ')} could not be counted. Re-run the check once the database is reachable — a failed read is not evidence that the shield is working.`,
            };
        }
        const absent = [
            trafficRead.missing ? 'ai_usage_log' : null,
            eventsRead.missing ? 'guardrail_events' : null,
        ].filter(Boolean);
        if (absent.length) {
            return {
                status: 'not_applicable',
                evidence: { ...evidence, ledgers_missing: absent },
                details: `DLP is enabled, but ${absent.join(' and ')} does not exist on this install, so Art. 32(1)(d) effectiveness cannot be measured.`,
            };
        }

        // Traffic nobody can be named for. MIN_TRAFFIC is this check's own
        // definition of "enough requests that the answer means something", so a
        // hole of that size is a population that could have carried the
        // evidence and was never judged. Saying not_applicable or pass on top
        // of it would be exactly the silence this check exists to break.
        // (In the bucket there is no such hole — that traffic is counted above.)
        // Both counts were read: the failed and absent cases returned above.
        const attributionBroken = /** @type {number} */ (strayTraffic) >= MIN_TRAFFIC;
        if (attributionBroken && /** @type {number} */ (traffic) < MIN_TRAFFIC) {
            return {
                status: 'warn',
                evidence: { ...evidence, attribution_complete: false },
                details: `DLP is enabled, but the AI traffic of the last ${WINDOW_DAYS} days cannot be attributed: ${strayTraffic} request(s) carry no organisation and no user to resolve one through, against ${traffic} request(s) that do belong to this organisation. Effectiveness is unassessed, not fine — record organization_id (or a user) on the usage log before reading this check as a verdict.`,
            };
        }

        const strayNote = strayTraffic
            ? ` A further ${strayTraffic} request(s) in the window carry no organisation and no resolvable user, so they belong to no organisation this check can name.`
            : '';

        if (/** @type {number} */ (traffic) < MIN_TRAFFIC) {
            return {
                // Not a pass: the subject of this check is whether the shield
                // demonstrably works, and below this volume that has not been
                // shown either way.
                status: 'not_applicable',
                evidence,
                details: `DLP is enabled, but with ${traffic} AI request(s) in ${WINDOW_DAYS} days${scopeSuffix} there is too little traffic to judge effectiveness — silence is expected at this volume, so nothing is demonstrated yet (at least ${MIN_TRAFFIC} requests are needed).${strayNote}`,
            };
        }
        if (events === 0) {
            const eventNote = strayEvents
                ? ` ${strayEvents} guardrail event(s) in the window carry no organisation and no resolvable user — the shield may be firing without attributing, which has to be fixed before this warning can be read either way.`
                : '';
            return {
                status: 'warn',
                evidence,
                details: `DLP is enabled and ${traffic} AI request(s) flowed in the last ${WINDOW_DAYS} days, but the guardrail log recorded zero events for ${population}. Verify the shield is actually in the request path (Art. 32(1)(d) requires testing effectiveness, not just switching features on).${eventNote}${strayNote}`,
            };
        }
        if (attributionBroken) {
            return {
                status: 'warn',
                evidence: { ...evidence, attribution_complete: false },
                details: `DLP is demonstrably active on the traffic that could be attributed (${events} guardrail event(s) across ${traffic} AI request(s) in the last ${WINDOW_DAYS} days), but ${strayTraffic} further request(s) carry no organisation and no resolvable user. That is a population large enough to judge on its own and it was not judged, so this is not yet a clean Art. 32(1)(d) result.`,
            };
        }
        return {
            status: 'pass',
            evidence,
            details: `DLP is demonstrably active: ${events} guardrail event(s) across ${traffic} AI request(s) in the last ${WINDOW_DAYS} days.${strayNote}`,
        };
    },
};
