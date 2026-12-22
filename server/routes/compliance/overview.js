// @typecheck
/**
 * Compliance — overview, the full PDF report and the score-over-time trend.
 *
 * GET /overview       — per-regulation scores, verification split, settings
 * GET /report.pdf     — every check with its latest result and evidence hash
 * GET /score-history  — one row per full sweep, for the Overview sparkline
 */

const express = require('express');
const { validate } = require('../../core/http/validate');
const { z, typeError } = require('../../utils/zod');

const DAYS_TEXT = 'days must be a whole number of days.';
/** `?dais=30` must not fall back to 90 days without saying so. */
const HistoryQuery = z.object({
    days: z.coerce.number({ error: typeError({ invalid: DAYS_TEXT }) })
        .int(DAYS_TEXT).min(1, DAYS_TEXT).max(365, 'days is at most 365.').optional(),
}).strict();
const log = require('../../telemetry/log');
const router = express.Router();

const complianceStore = require('../../stores/complianceStore');
const runner = require('../../compliance/runner');
const registry = require('../../compliance/registry');
const userStore = require('../../stores/userStore');
const frameworks = require('../../compliance/frameworks');
const { onEvidenceWriteFailed } = require('../../compliance/evidence/writeFailures');
const { resolveOrgId, REGULATION_KEY, computeVerificationSummary, activeResultsFilter, readLicensedRegulations } = require('./shared');
const { redactSettings } = require('../../usecases/compliance/settingsAccess');

// requireAuth is the canonical gate from auth/permissions (verifies the
// user still exists in the DB, cached 5s, and destroys deleted-user sessions).
const { requireAuth, requirePermission } = require('../../auth/permissions');

// ───────────────── Score model ─────────────────
// Shared with the runner's per-run snapshot — see compliance/score.js.

const { SEVERITY_WEIGHT, computeScore, scoresByFramework, activeSnapshot, forRegulation } = require('../../compliance/score');
const { historicalFrameworkScores } = require('../../usecases/compliance/reportData');
const { includesCheck } = require('../../compliance/selection');
const { fallback } = require('../../utils/bestEffort');
const { coveredScope } = require('../monitoringOrg.mts');

const AUTO_RUN_STALE_MS = 6 * 60 * 60 * 1000;
const recentlyStarted = new Map();

/** @param {string} orgId */
function refreshStale(orgId, revision = null) {
    const key = `${orgId}:${revision ?? ''}`;
    const now = Date.now();
    const last = recentlyStarted.get(key) || 0;
    if (now - last < AUTO_RUN_STALE_MS) return;
    if (recentlyStarted.size >= 5000) recentlyStarted.delete(recentlyStarted.keys().next().value);
    recentlyStarted.set(key, now);
    runner.runAll(orgId, { runType: 'scheduled' }).then(rows => {
        if (!rows.length && recentlyStarted.get(key) === now) recentlyStarted.delete(key);
    }).catch(e => {
        if (recentlyStarted.get(key) === now) recentlyStarted.delete(key);
        log.warn('[Compliance] background refresh failed:', e.name);
    });
}

// ───────────────── Overview ─────────────────

/**
 * The display name of the organisation an overview covers, through
 * routes/monitoringOrg.mts coveredScope (tested there): best effort, so a
 * failed lookup is a missing name, not a 500. The shared 'default' bucket has
 * no name.
 * @param {string} orgId
 * @returns {Promise<string | null>}
 */
async function organizationName(orgId) {
    const named = orgId && orgId !== 'default' ? orgId : null;
    return (await coveredScope(named, false, (id) => userStore.getOrganization(id))).organizationName;
}

function overviewScores(latest, activeRegs) {
    // Legacy keys (gdpr/aia/iso) stay for the existing clients …
    /** @type {Record<string, ReturnType<typeof computeScore>>} */
    const perRegulation = {};
    for (const reg of Object.keys(REGULATION_KEY)) {
        if (!activeRegs.has(reg)) continue;
        perRegulation[/** @type {Record<string, string>} */ (REGULATION_KEY)[reg]] = scoreIfMeasured(forRegulation(latest, reg));
    }
    // … and every active framework lands under frameworks.<id>, with its
    // own verification split (a shared check counts once per framework).
    const byFramework = scoresByFramework(latest, activeRegs);
    /** @type {Record<string, unknown>} */
    const frameworkScores = {};
    /** @type {Record<string, ReturnType<typeof computeVerificationSummary>>} */
    const frameworkVerification = {};
    for (const [fwId, s] of Object.entries(byFramework)) {
        if (s == null) continue;
        frameworkScores[fwId] = s.score;
        const reg = frameworks.regulationOf(fwId);
        const rows = forRegulation(latest, reg);
        frameworkVerification[fwId] = computeVerificationSummary(rows);
    }
    return {
        ...perRegulation, frameworks: frameworkScores,
        frameworks_detail: byFramework, verification_summary_by_framework: frameworkVerification,
    };
}

router.get('/overview', requireAuth, requirePermission('admin_compliance'), async (req, res) => {
    const orgId = await resolveOrgId(req);
    const isActive = await activeResultsFilter(orgId, { req });
    const activeRegs = isActive.active;
    const [settings, initial, name, licensed] = await Promise.all([
        complianceStore.getSettings(orgId), complianceStore.getLatestPerCheck(orgId, { onlyCurrent: true }), organizationName(orgId),
        readLicensedRegulations(orgId, { req }),
    ]);
    let latest = initial.filter(isActive);
    let firstScanRan = false;
    if (!latest.length && activeRegs.size && !activeRegs.scopeRevision) {
        // Concurrent first visits share the scheduler's sweep in runner.js.
        const measured = await runner.runAll(orgId, { runType: 'scheduled' });
        firstScanRan = measured.length > 0;
        latest = (await complianceStore.getLatestPerCheck(orgId, { onlyCurrent: true })).filter(isActive);
    }
    const lastRunAt = latest.reduce((latestAt, row) =>
        !latestAt || new Date(row.run_at) > new Date(latestAt) ? row.run_at : latestAt, null);
    if (activeRegs.size && ((lastRunAt && Date.now() - new Date(lastRunAt).getTime() > AUTO_RUN_STALE_MS)
        || (!lastRunAt && activeRegs.scopeRevision))) {
        refreshStale(orgId, activeRegs.scopeRevision);
    }
    const scores = overviewScores(latest, activeRegs);
    const history = activeRegs.scopeRevision
        ? await historyFor(orgId, req, 365, activeRegs) : [];
    const historical = latest.length ? null : history.at(-1) ?? null;
    const historicalFrameworks = historicalFrameworkScores(history, scores.frameworks_detail);
    res.json({
        organization_id: orgId,
        // The name the hub's subtitle shows; null for the shared 'default' bucket or a failed lookup.
        organization_name: name,
        onboarded: !!settings.onboarded_at,
        settings: redactSettings(orgId, licensed, settings),
        overall: scoreIfMeasured(latest),
        ...scores,
        verification_summary: computeVerificationSummary(latest),
        last_run_at: lastRunAt,
        total_checks: registry.getAll().filter(check => includesCheck(check, activeRegs)).length,
        historical,
        historical_frameworks: historicalFrameworks,
        active_regulations: [...activeRegs],
        first_scan_ran: firstScanRan,
        score_formula: {
            weights: SEVERITY_WEIGHT,
            rule: 'score = round(sum(weight × statusFactor) / sum(weight) × 100), where statusFactor is 1.0 (pass), 0.5 (warn), 0 (fail). "not_applicable" rows are excluded from the denominator.',
        },
    });
});

// Full compliance report as PDF — scores, verification split, every check with
// its latest result and evidence hash. PDF+JSON only (project rule: no CSV).
router.get('/report.pdf', requireAuth, requirePermission('admin_compliance'), async (req, res) => {
    const orgId = await resolveOrgId(req);
    const actorId = req.session?.user?.id || null;
    const isActive = await activeResultsFilter(orgId, { req });
    const [latest, org] = await Promise.all([
        complianceStore.getLatestPerCheck(orgId, { includeEvidence: true, onlyCurrent: true }).then(results => results.filter(isActive)),
        userStore.getOrganization(orgId).catch((e) => fallback('routes/compliance/overview:anon', e, null)),
    ]);
    const { reportData } = require('../../usecases/compliance/reportData');
    const history = isActive.active.scopeRevision ? await historyFor(orgId, req, 365, isActive.active) : [];
    const report = reportData({ latest, active: isActive.active, history, orgName: org?.name || orgId });
    const { buildComplianceReport } = require('../../utils/compliancePdf');
    const { buffer, hash } = await buildComplianceReport(report);
    // The PDF still goes out if the ledger write fails, but "who exported
    // the compliance report, when" is exactly what the trail is for, so the
    // rejection is reported rather than swallowed.
    const evidenceRow = {
        organization_id: orgId,
        check_id: /** @type {string | null} */ (null),
        subject_type: 'export',
        subject_id: 'report.pdf',
        hash,
        payload: { action: 'report_pdf_generated', by: actorId, at: new Date().toISOString(), sha256: hash },
    };
    await complianceStore.addEvidence(evidenceRow).catch(onEvidenceWriteFailed(evidenceRow));
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', 'attachment; filename="compliance-report.pdf"');
    res.send(buffer);
});

function scoreIfMeasured(rows) {
    const score = computeScore(rows);
    return rows.length ? score : { ...score, score: null };
}

/**
 * @param {string} orgId
 * @param {import('express').Request<any, any, any, any>} req
 * @param {number} days
 * @param {import('../../compliance/selection').Selection} active
 */
async function historyFor(orgId, req, days, active) {
    const licensed = await readLicensedRegulations(orgId, { req });
    if (!licensed.size) return [];
    const rows = await complianceStore.getScoreHistory(orgId, days);
    return rows.map(row => {
        const measured = row.measured_regulations;
        const legacyMeasured = Object.entries(row.scores || {}).filter(([, score]) => score != null)
            .map(([id]) => frameworks.regulationOf(id));
        const matchingScope = (row.scope_revision ?? null) === (active.scopeRevision ?? null)
            && (Array.isArray(measured)
                ? measured.length === active.size && measured.every(reg => active.has(reg))
                : active.size > 0 && legacyMeasured.every(reg => active.has(reg)));
        const snapshot = activeSnapshot(row, licensed);
        return {
            ...snapshot,
            measured_regulations: Array.isArray(measured) ? measured.filter(reg => licensed.has(reg)) : null,
            historical: !matchingScope,
        };
    });
}

// One point per full sweep. Historical points retain their original scope.
router.get('/score-history', requireAuth, requirePermission('admin_compliance'), validate({ query: HistoryQuery }), /** @param {import('express').Request<{}, any, any, { days?: number }>} req */ async (req, res) => {
    const orgId = await resolveOrgId(req);
    const { active } = await activeResultsFilter(orgId, { req });
    res.json(await historyFor(orgId, req, req.query.days ?? 90, active));
});

module.exports = router;
