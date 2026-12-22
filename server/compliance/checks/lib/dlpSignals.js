// @typecheck strict
/**
 * Common input for GDPR Art. 32 and ISO A.8.11/12. Only configuration
 * and aggregate counts cross this boundary. No messages or matched values.
 */
const { getOne } = require('../../../db');
const configStore = require('../../../stores/configStore');
const { isMissingTable } = require('../../../utils/isMissingTable');
const { hasInputProtection } = require('../../../core/privacy/piiDetection/inputProtection');
const { effectiveCustomSelection } = require('../../../core/privacy/customTypes/resolve');
const { resolveRegexCollections } = require('../../../core/privacy/regexCollections.mts');
const { readForRun } = require('../../lib/runReads.mts');

const WINDOW_DAYS = 30;
const MIN_TRAFFIC = 25;
const NO_ORG_ORG_ID = 'default';
const NO_ORG_ON_ROW = "(t.organization_id IS NULL OR t.organization_id = '')";
const MEMBER_ORG_SQL = `NULLIF(u."organizationId", '')`;

// Count live interventions. A simulation, a failed scan, a permitted
// disclosure or an unrelated security event cannot demonstrate enforcement.
const BLOCKED = "('blocked', 'tool_blocked', 'search_blocked')";
const MASKED = "('redacted', 'tokenized', 'tool_result_redacted')";
const INTERVENTIONS = `AND t.is_dry_run = false
    AND (t.violation_type IN ('pii', 'regex')
      OR (t.violation_type = 'dlp_decision'
        AND TRIM(t.violation_categories) NOT IN ('', 'scan_failed', 'privacy_protection_unavailable', 'ask_timeout', 'user_blocked')))
    AND (t.action_taken IN ${BLOCKED} OR t.action_taken IN ${MASKED})`;

/**
 * Attribute both ledgers identically. Prefer the explicit org, then the
 * member. Only 'default' owns unresolvable rows. Narrow by the indexed org
 * column before filtering so a tenant need not read everyone else's traffic.
 * @param {'ai_usage_log' | 'guardrail_events'} table
 * @param {string} orgId
 */
function buildCountQuery(table, orgId) {
    const bucket = orgId === NO_ORG_ORG_ID;
    const events = table === 'guardrail_events';
    const own = `(t.organization_id = $1 OR (${NO_ORG_ON_ROW} AND ${MEMBER_ORG_SQL} = $1))`;
    const belongs = !orgId ? 'TRUE' : bucket ? `(${own} OR (${NO_ORG_ON_ROW} AND ${MEMBER_ORG_SQL} IS NULL))` : own;
    const unknown = !orgId || bucket ? '0' : `COUNT(*) FILTER (WHERE ${NO_ORG_ON_ROW} AND u.id IS NULL)::int`;
    const breakdown = events ? `,
        COUNT(*) FILTER (WHERE ${belongs} AND t.action_taken IN ${BLOCKED})::int AS blocked_events,
        COUNT(*) FILTER (WHERE ${belongs} AND t.action_taken IN ${MASKED})::int AS redacted_events` : '';
    return `SELECT COUNT(*) FILTER (WHERE ${belongs})::int AS c, ${unknown} AS unattributed${breakdown}
        FROM ${table} t
        ${orgId ? 'LEFT JOIN users u ON u.id = t.user_id' : ''}
        WHERE t.timestamp >= NOW() - INTERVAL '${WINDOW_DAYS} days'
          ${orgId ? `AND (t.organization_id = $1 OR ${NO_ORG_ON_ROW})` : ''}
          ${events ? INTERVENTIONS : ''}`;
}

/** @param {'ai_usage_log' | 'guardrail_events'} table
 * @param {string} orgId
 */
async function countInWindow(table, orgId) {
    try {
        const row = await getOne(buildCountQuery(table, orgId), orgId ? [orgId] : []);
        return {
            count: row?.c ?? 0, unattributed: row?.unattributed ?? 0,
            blocked: row?.blocked_events ?? 0, redacted: row?.redacted_events ?? 0,
            missing: false, error_code: null,
        };
    } catch (e) {
        const code = /** @type {{code?: string}} */ (e)?.code;
        return { ...unread, missing: isMissingTable(e), error_code: code && /^[0-9A-Z]{5}$/.test(code) ? code : 'unknown' };
    }
}

const unread = { count: null, unattributed: null, blocked: null, redacted: null, missing: false, error_code: null };

/**
 * @param {{enabled?: boolean, scope?: {userInput?: boolean, agentOutput?: boolean}, collectionIds?: string[]} | null} policy
 * @param {{regexGuardrails?: Parameters<typeof resolveRegexCollections>[1]}} ai
 */
function regexInUse(policy, ai) {
    if (!policy?.enabled || (policy.scope && !policy.scope.userInput && !policy.scope.agentOutput)) return false;
    return resolveRegexCollections(policy.collectionIds, ai.regexGuardrails).rulesWithNames.length > 0;
}

/** @param {string} orgId */
async function readProtection(orgId) {
    const [stored, config, direct] = await Promise.all([
        configStore.getConfig(`org_privacy_shield_${orgId || NO_ORG_ORG_ID}`),
        configStore.getConfig('ai'),
        configStore.getConfig('direct_chat_regex_guardrails'),
    ]);
    const ai = config || {};
    const shield = stored?.enabled ? {
        ...stored,
        piiDetectionCategories: (await effectiveCustomSelection(stored, orgId)).piiDetectionCategories,
    } : null;
    const orgRegex = regexInUse(shield, ai);
    const directRegex = regexInUse(direct, ai);
    const regexEnabled = orgRegex || directRegex;
    const piiEnabled = hasInputProtection(ai, shield);
    return { regexEnabled, directOnly: directRegex && !orgRegex, piiEnabled, orgPolicy: !!shield };
}

/** @param {string} orgId */
function protectionForRun(orgId) {
    return readForRun(orgId, readProtection);
}

/** @param {string} orgId */
async function readSignals(orgId) {
    const { regexEnabled, directOnly, piiEnabled, orgPolicy } = await protectionForRun(orgId);
    const layersOn = Number(regexEnabled) + Number(piiEnabled);
    const [trafficRead, eventsRead] = layersOn ? await Promise.all([
        countInWindow('ai_usage_log', orgId), countInWindow('guardrail_events', orgId),
    ]) : [unread, unread];
    const evidence = {
        window_days: WINDOW_DAYS,
        regex_guardrails: regexEnabled,
        regex_direct_only: directOnly,
        pii_detection: piiEnabled,
        source: orgPolicy ? 'org_privacy_shield' : 'global_ai_config',
        ai_requests: trafficRead.count,
        total_events: eventsRead.count,
        blocked_events: eventsRead.blocked,
        redacted_events: eventsRead.redacted,
        guardrail_table_missing: eventsRead.missing || undefined,
    };
    const failed = [
        trafficRead.error_code && !trafficRead.missing && `ai_usage_log (SQL state ${trafficRead.error_code})`,
        eventsRead.error_code && !eventsRead.missing && `guardrail_events (SQL state ${eventsRead.error_code})`,
    ].filter(Boolean);
    return { layersOn, evidence, trafficRead, eventsRead, failed };
}

/** @param {string} orgId */
function dlpSignals(orgId) {
    return readForRun(orgId, readSignals);
}

module.exports = { dlpSignals, protectionForRun, WINDOW_DAYS, MIN_TRAFFIC, NO_ORG_ORG_ID };
