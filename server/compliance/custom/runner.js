// @typecheck strict
/**
 * Custom-framework runner — evaluates every ACTIVE org-defined framework
 * (stores/customFrameworkStore) and persists one row per check through
 * complianceStore.recordCheckResult with regulation 'CUSTOM' and the
 * framework's code, so the ordinary check tables, evidence chain and score
 * history carry them like built-in checks.
 *
 * Called by compliance/runner.js after the static loop (guarded require; only
 * when 'CUSTOM' is an active regulation for the org). Returns
 *   { rows: [...resultRows], scores: { 'custom:<frameworkId>': n | null } }
 * — the static runner merges `scores` into the snapshot JSONB.
 *
 * Status per check (in this order):
 *   1. mapped_check_id → the latest persisted result of that built-in check
 *      is copied (status + severity) with evidence { satisfied_by, source_run_at };
 *      a per-source check answers with its worst live verdict over its
 *      subjects and its coverage row (retired slots excluded), a global check
 *      with its global row; no such row yet → 'warn' ("mapped check has not run").
 *   2. latest attestation:
 *        none      → 'fail'  (or 'warn' during the 30-day grace after the framework was created)
 *        expired   → 'warn'
 *        compliant → 'pass' · partial → 'warn' · non_compliant → 'fail' · not_applicable → 'na'
 *   3. evidence_required && the attestation carries no evidence_refs → capped at 'warn'.
 */

const complianceStore = require('../../stores/complianceStore');
const customFrameworkStore = require('../../stores/customFrameworkStore');
const log = require('../../telemetry/log');
const registry = require('../registry');
const { isCurrent } = require('../selection');

const GRACE_DAYS = 30;
const GRACE_MS = GRACE_DAYS * 24 * 60 * 60 * 1000;

/** @type {Readonly<Record<string, string>>} */
const OUTCOME_STATUS = Object.freeze({
    compliant: 'pass',
    partial: 'warn',
    non_compliant: 'fail',
    not_applicable: 'na',
});

/** @type {Record<string, number>} */
const STATUS_RANK = { na: 0, pass: 1, warn: 2, fail: 3 };

/** Built-in statuses, worst highest; not_applicable ranks below them all. */
/** @type {Record<string, number>} */
const MAPPED_RANK = { fail: 3, warn: 2, pass: 1 };

/**
 * @typedef {{ severity?: string, mapped_check_id?: string, evidence_required?: boolean }} CustomCheckRow
 */
/**
 * @typedef {{ id?: string, outcome?: string, attested_at?: string, expires_at?: string|Date,
 *   evidence_refs?: string|any[] }} AttestationRow
 */
/**
 * @typedef {{ status?: string, severity?: string, check_id?: string, details?: string,
 *   run_at?: string }} MappedResultRow
 */

/**
 * The worse of two statuses — used to cap a 'pass' at 'warn' when evidence is missing.
 * @param {string} a
 * @param {string} b
 */
function worst(a, b) {
    if (a === 'na') return b;
    if (b === 'na') return a;
    return (STATUS_RANK[a] ?? 0) >= (STATUS_RANK[b] ?? 0) ? a : b;
}

/**
 * @param {{ created_at?: string | Date } | null | undefined} framework
 * @param {number} now
 */
function _inGrace(framework, now) {
    const created = framework?.created_at ? new Date(framework.created_at).getTime() : NaN;
    if (Number.isNaN(created)) return false;
    return now - created < GRACE_MS;
}

/**
 * @param {AttestationRow} att
 */
function _hasEvidenceRefs(att) {
    const refs = att?.evidence_refs;
    if (Array.isArray(refs)) return refs.length > 0;
    if (typeof refs === 'string') {
        try { return Array.isArray(JSON.parse(refs)) && JSON.parse(refs).length > 0; } catch { return false; }
    }
    return false;
}

/**
 * Pure: the status/details/evidence for one custom check.
 *
 * @param {CustomCheckRow} check            compliance_custom_checks row
 * @param {{ created_at?: string | Date } | null | undefined} framework        compliance_custom_frameworks row
 * @param {AttestationRow|null} attestation latest attestation (or null)
 * @param {MappedResultRow|null} mappedRow   latest built-in result for check.mapped_check_id (or null)
 * @param {number} now              Date.now()
 */
function evaluateCheck(check, framework, attestation, mappedRow, now = Date.now()) {
    const severity = check.severity || 'medium';

    if (check.mapped_check_id) {
        if (mappedRow) {
            return {
                status: mappedRow.status,
                severity: mappedRow.severity || severity,
                details: `Satisfied by built-in check ${mappedRow.check_id}: ${mappedRow.details || mappedRow.status}`,
                evidence: {
                    mode: 'mapped',
                    satisfied_by: mappedRow.check_id,
                    source_run_at: mappedRow.run_at || null,
                    source_status: mappedRow.status,
                },
            };
        }
        return {
            status: 'warn',
            severity,
            details: `Mapped to built-in check ${check.mapped_check_id}, which has not produced a result yet`,
            evidence: { mode: 'mapped', satisfied_by: check.mapped_check_id, source_run_at: /** @type {string | null} */ (null) },
        };
    }

    if (!attestation) {
        const grace = _inGrace(framework, now);
        return {
            status: grace ? 'warn' : 'fail',
            severity,
            details: grace
                ? `Not attested yet (grace period of ${GRACE_DAYS} days after framework creation)`
                : 'Not attested',
            evidence: { mode: 'attestation', attestation_id: /** @type {string | null} */ (null), grace },
        };
    }

    const expired = !customFrameworkStore.isCurrent(attestation, now);
    const baseEvidence = {
        mode: 'attestation',
        attestation_id: attestation.id,
        outcome: attestation.outcome,
        attested_at: attestation.attested_at || null,
        expires_at: attestation.expires_at || null,
        evidence_refs: _hasEvidenceRefs(attestation)
            ? (Array.isArray(attestation.evidence_refs) ? attestation.evidence_refs : JSON.parse(/** @type {string} */ (attestation.evidence_refs))).length
            : 0,
    };

    if (expired) {
        return {
            status: 'warn',
            severity,
            details: `Attestation expired on ${new Date(/** @type {string} */ (attestation.expires_at)).toISOString().slice(0, 10)} — re-attest`,
            evidence: { ...baseEvidence, expired: true },
        };
    }

    let status = OUTCOME_STATUS[/** @type {string} */ (attestation.outcome)] || 'fail';
    let details = `Attested ${attestation.outcome}`;
    if (check.evidence_required && !_hasEvidenceRefs(attestation) && status !== 'na') {
        status = worst(status, 'warn');
        details += ' — evidence required but none attached';
    }
    return { status, severity, details, evidence: { ...baseEvidence, expired: false, evidence_required: !!check.evidence_required } };
}

/**
 * Run every active custom framework for the org. Frameworks in 'draft' or
 * 'archived' are skipped. Never throws for a single framework — a failure is
 * logged and the others still run.
 * @param {string} orgId
 * @param {{ runType?: string, active?: import('../selection').Selection, sameScope?: () => Promise<boolean> }} [opts]
 */
async function runAll(orgId, { runType = 'scheduled', active: selected, sameScope } = {}) {
    if (!orgId) throw new Error('orgId is required');
    const now = Date.now();
    const frameworks = (await customFrameworkStore.listFrameworks(orgId)) || [];
    const active = frameworks.filter(f => f.status === 'active');
    /** @type {(Record<string, any> & { status: string })[]} */
    const rows = [];
    /** @type {Record<string, number | null>} */
    const scores = {};
    if (!active.length) return { rows, scores };

    /** @type {Map<string, Record<string, any>> | null} */
    let latestBuiltin = null;
    /** @param {string} checkId */
    const builtinFor = async (checkId) => {
        if (!latestBuiltin) {
            const all = (await complianceStore.getLatestPerCheck(orgId, { onlyCurrent: true })) || [];
            /** @type {Map<string, Record<string, any>[]>} */
            const byCheck = new Map();
            for (const r of all) {
                // A retired slot is a subject that no longer exists.
                if (r?.evidence?.retired === true || (selected && !isCurrent(r, registry.get(r.check_id) || r, selected))) continue;
                if (!byCheck.has(r.check_id)) byCheck.set(r.check_id, []);
                /** @type {unknown[]} */ (byCheck.get(r.check_id)).push(r); // set on the line above
            }
            latestBuiltin = new Map();
            for (const [id, rows] of byCheck) {
                // A per-source check answers for its whole population: the
                // worst of its subject verdicts and its coverage row (which
                // fails when there are things to examine but no verdicts).
                // Its global slot only ever holds a placeholder ("No subjects
                // to evaluate.") that is kept forever. A global check writes no
                // coverage row, so it keeps its global row.
                const pool = rows.filter(r => r.scope_type === 'per-source' || r.scope_type === 'coverage');
                latestBuiltin.set(id, pool.length
                    ? pool.reduce((a, b) => ((MAPPED_RANK[b.status] || 0) > (MAPPED_RANK[a.status] || 0) ? b : a))
                    : (rows.find(r => r.scope_type === 'global') || rows[0]));
            }
        }
        return latestBuiltin.get(checkId) || null;
    };

    for (const fw of active) {
        if (sameScope && !await sameScope()) break;
        const fwRows = [];
        try {
            const checks = (await customFrameworkStore.listChecks(orgId, fw.id)) || [];
            const prefix = `CUSTOM-${fw.code}-`;
            const attestations = (await customFrameworkStore.listLatestByPrefix(orgId, prefix)) || [];
            const latestByCheck = new Map();
            for (const a of attestations) {
                if (a.subject_id) continue; // framework items are unscoped; subject-scoped rows belong to Machinery etc.
                if (!latestByCheck.has(a.check_id)) latestByCheck.set(a.check_id, a);
            }

            for (const chk of checks) {
                const checkId = customFrameworkStore.customCheckId(fw.code, chk.ref);
                const mappedRow = chk.mapped_check_id ? await builtinFor(chk.mapped_check_id) : null;
                const attestation = chk.mapped_check_id ? null : (latestByCheck.get(checkId) || null);
                const ev = evaluateCheck(chk, fw, attestation, mappedRow, now);
                const row = {
                    organization_id: orgId,
                    check_id: checkId,
                    regulation: 'CUSTOM',
                    framework_code: fw.code,
                    framework_id: fw.id,
                    article: chk.ref,
                    severity: ev.severity,
                    status: /** @type {string} */ (ev.status), // a mapped verdict copies the stored result's status
                    details: ev.details,
                    evidence: { ...ev.evidence, custom_check_row_id: chk.id, title: chk.title },
                    scope_type: 'global',
                    scope_id: /** @type {string | null} */ (null),
                    run_type: runType,
                    scope_revision: selected?.scopeRevision ?? null,
                    measured_regulations: ['CUSTOM'],
                };
                try {
                    await complianceStore.recordCheckResult(row);
                } catch (e) {
                    log.warn(`[CustomRunner] persist failed for ${checkId} org="${orgId}":`, /** @type {Error} */ (e).message);
                }
                fwRows.push(row);
            }
        } catch (e) {
            log.warn(`[CustomRunner] framework ${fw.code} failed for org="${orgId}":`, /** @type {Error} */ (e).message);
        }
        rows.push(...fwRows);
        scores[`custom:${fw.id}`] = fwRows.length ? _score(fwRows) : null;
    }
    return { rows, scores };
}

/** @param {Array<{ status?: string, [k: string]: unknown }>} fwRows */
function _score(fwRows) {
    try {
        const score = require('../score');
        const r = score.customFrameworkScore(fwRows);
        return typeof r === 'number' ? r : (r?.score ?? null);
    } catch {
        return null;
    }
}

module.exports = {
    runAll,
    evaluateCheck,
    worst,
    GRACE_DAYS,
    OUTCOME_STATUS,
};
