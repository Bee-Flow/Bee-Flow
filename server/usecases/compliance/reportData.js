// @typecheck strict
const { isCurrent, regulationsFor } = require('../../compliance/selection');
const { computeScore, scoresByFramework } = require('../../compliance/score');
const registry = require('../../compliance/registry');
const frameworks = require('../../compliance/frameworks');
const { verificationOf, computeVerificationSummary } = require('../../compliance/verification');

/**
 * @typedef {{ historical: boolean, captured_at?: string | Date, scores?: Record<string, number | null> }} HistoryPoint
 * @typedef {{ check_id: string, regulation: string, status: string, measured_regulations?: string[] | null,
 *   article?: string, run_at?: string | Date, severity?: string, details?: string | null,
 *   scope_id?: string | null, evidence_hash?: string | null,
 *   evidence?: { mode?: unknown, satisfied_by?: unknown, source_run_at?: unknown } | null }} AssessmentResult
 */

/** @param {HistoryPoint[]} history @param {Record<string, unknown>} current */
function historicalFrameworkScores(history, current) {
    /** @type {Record<string, {score: number | null, captured_at?: string | Date}>} */
    const historical = {};
    for (const point of history) {
        if (!point.historical) continue;
        for (const [id, score] of Object.entries(point.scores || {})) {
            if (current[id] == null) historical[id] = { score, captured_at: point.captured_at };
        }
    }
    return historical;
}

/**
 * @param {AssessmentResult} row
 * @param {ReadonlySet<string>} active
 * @param {Record<string, string>} titles
 */
function reportRow(row, active, titles) {
    const def = registry.get(row.check_id);
    const mapped = [...regulationsFor(def || row)].flatMap(reg => reg && active.has(reg) ? [reg] : []);
    const measured = new Set(row.measured_regulations ?? mapped);
    const scope = mapped.filter(reg => measured.has(reg));
    const refs = scope.flatMap(reg => {
        const tags = (def?.frameworks || []).filter((/** @type {{regulation: string, ref: string}} */ tag) => tag.regulation === reg);
        if (tags.length) return tags.map((/** @type {{ref: string}} */ tag) => ({ regulation: reg, ref: tag.ref }));
        return [{ regulation: reg, ref: reg === row.regulation ? row.article : null }];
    });
    return {
        regulation: scope[0], refs, run_at: row.run_at,
        severity: row.severity, verification: verificationOf(row) ?? 'unknown',
        title: (def?.titleKey && titles[def.titleKey]) || row.check_id, status: row.status,
        details: row.details, scope_id: row.scope_id || null, evidence_hash: row.evidence_hash || null,
    };
}

/**
 * @param {{ latest: AssessmentResult[], active: Set<string>, history?: HistoryPoint[],
 *   orgName: string, generatedAt?: string }} options
 */
function reportData({ latest, active, history = [], orgName, generatedAt = new Date().toISOString() }) {
    const { GUI_DEFAULTS } = require('../../i18n/defaults/en');
    const titles = /** @type {Record<string, string>} */ (GUI_DEFAULTS);
    const current = latest.filter(row => isCurrent(row, registry.get(row.check_id) || row, active));
    const frameworkScores = scoresByFramework(current, active);
    const overall = current.length ? computeScore(current) : { score: null };
    return {
        orgName, generatedAt, overall, frameworkScores,
        activeRegulations: [...active],
        historicalFrameworks: historicalFrameworkScores(history, frameworkScores),
        labels: Object.fromEntries([...frameworks.listBuiltin().map(fw => [fw.id, titles[fw.name_key] || fw.regulation_code]), ['custom', 'Custom frameworks']]),
        verificationSummary: computeVerificationSummary(current),
        rows: current.map(row => reportRow(row, active, titles)),
    };
}

module.exports = { historicalFrameworkScores, reportData };
