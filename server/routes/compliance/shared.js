/** @typedef {import('../../auth/orgScope').OrgScopeRequest} OrgScopeRequest */
// @typecheck
/**
 * Compliance routes — shared helpers.
 *
 * Org resolution, the regulation/verification vocabulary the overview and the
 * evidence bundle both speak, the ISO control↔check index, the SoA evidence
 * writer, the clause 4–10 conformity builder and the lazy ISMS process store
 * accessors: everything more than one sub-router under routes/compliance/
 * needs.
 */

const crypto = require('crypto');
const complianceStore = require('../../stores/complianceStore');
const soaStore = require('../../stores/soaStore');
const ismsDocStore = require('../../stores/ismsDocStore');
const registry = require('../../compliance/registry');
const { orgScope } = require('../../auth/orgScope');
const { deploymentMode } = require('../../license');
const { HttpError } = require('../../core/http/errors');
const { fallback, bestEffort } = require('../../utils/bestEffort');

// The HOME org, read through auth/orgScope.js. 'default' is the single-tenant
// install's org key, not an error signal — see resolveOrgIdStrict for the
// routes that must not accept it.
/**
 * @param {OrgScopeRequest | null} req
 */
async function resolveOrgId(req) {
    const home = (await orgScope(req)).homeOrgId;
    if (home) return home;
    // On a shared instance a caller without a home organisation (a group-only
    // membership) has no bucket of their own; the shared one is nobody's.
    if (deploymentMode() === 'self-hosted') return 'default';
    throw new HttpError(403, 'org_required', 'This action needs a home organisation.');
}

// Regulation id → response/report key ('GDPR' → overview.gdpr etc.).
const REGULATION_KEY = { GDPR: 'gdpr', AIA: 'aia', ISO27001: 'iso' };

// Split the latest results by how each check is verified (see registry.js) so
// the UI can say "N verified automatically · M self-attested" instead of
// presenting attested declarations as verified facts.
function computeVerificationSummary(results) {
    /** @type {Record<string, { total: number; pass: number; }>} */
    const summary = {
        automated: { total: 0, pass: 0 },
        attestation: { total: 0, pass: 0 },
        hybrid: { total: 0, pass: 0 },
    };
    for (const r of results) {
        if (r.status === 'not_applicable') continue;
        const check = registry.get(r.check_id);
        const v = summary[check?.verification] ? check.verification : 'automated';
        summary[v].total++;
        if (r.status === 'pass') summary[v].pass++;
    }
    return summary;
}

// Strict org resolution for routes whose data is org-scoped by contract: a
// session without an organisation gets 403 `no_organisation` instead of the
// silent 'default' fallback resolveOrgId keeps for legacy callers.
/**
 * @param {OrgScopeRequest | null} req
 */
async function resolveOrgIdStrict(req) {
    return (await orgScope(req)).homeOrgId;
}

// Express helper around resolveOrgIdStrict: sends the 403 and returns null
// when the org is missing, so handlers read `const orgId = await requireOrgId(req, res); if (!orgId) return;`.
async function requireOrgId(/** @type {import('express').Request} */ req, /** @type {import('express').Response} */ res) {
    const orgId = await resolveOrgIdStrict(req);
    if (!orgId) {
        res.status(403).json({ error: 'no_organisation' });
        return null;
    }
    return orgId;
}

// framework ref → [check ids] for one regulation code, over the generalised
// `check.frameworks[]` (home article + ISO controls + explicit extra tags). For
// ISO27001 this is the SoA join (control 'A.5.20' → checks that count for it);
// for every other regulation it answers "which checks cover Art. 21(2)(d)".
/**
 * @param {string} [code]
 */
function checksByFrameworkRef(code = 'ISO27001') {
    const map = {};
    for (const c of registry.getAll()) {
        const tags = Array.isArray(c.frameworks) ? c.frameworks : [];
        const seen = new Set();
        for (const f of tags) {
            if (!f || f.regulation !== code || !f.ref || seen.has(f.ref)) continue;
            seen.add(f.ref);
            (map[f.ref] = map[f.ref] || []).push(c.id);
        }
        // Legacy ISO checks registered before frameworks[] existed keep working.
        if (code === 'ISO27001' && c.regulation === 'ISO27001' && Array.isArray(c.controls)) {
            for (const ref of c.controls) {
                if (seen.has(ref)) continue;
                seen.add(ref);
                (map[ref] = map[ref] || []).push(c.id);
            }
        }
    }
    return map;
}

// Old name kept as an alias — the SoA and audit-pack routers still import it.
function _isoChecksByControl() { return checksByFrameworkRef('ISO27001'); }

// Never broaden a viewer's scope if the framework policy cannot be read.
/** @param {string} orgId */
async function readActiveRegulations(orgId, opts = {}) {
    try {
        return await require('../../compliance/frameworkPolicy').activeRegulations(orgId, opts);
    } catch (e) {
        bestEffort('compliance:frameworkPolicy', e);
        throw new HttpError(503, 'framework_policy_unavailable', 'Framework policy unavailable');
    }
}

// Result rows whose check's HOME regulation is active for the org. A disabled
// framework's rows never surface (they are not run or persisted either — rows
// from before a disable are hidden the same way). Regulations the policy does
// not know (legacy rows of a deleted check) fall back to the row's own column.
/**
 * @param {string} orgId
 */
async function activeResultsFilter(orgId, opts = {}) {
    const active = await readActiveRegulations(orgId, opts);
    return Object.assign((row) => {
        if (!row) return false;
        const check = registry.get(row.check_id);
        const reg = check?.regulation || row.regulation || null;
        if (!reg) return true;
        return active.has(reg);
    }, { active });
}

// Clause 4–10 conformity pack — the Stage-1 deliverable. Collects what the
// tooling can PROVE per clause and says "not recorded" where it cannot; the
// ISMS process stores (risks, audits, reviews) plug in as they ship.
/**
 * @param {string} orgId
 */
async function _buildClauseConformity(orgId) {
    const [docs, soaStats, latest, history, settings] = await Promise.all([
        ismsDocStore.listDocs(orgId).catch((e) => fallback('routes/compliance/shared:_buildClauseConformity', e, [])),
        soaStore.getStats(orgId).catch((e) => fallback('routes/compliance/shared:_buildClauseConformity#2', e, null)),
        complianceStore.getLatestPerCheck(orgId).catch((e) => fallback('routes/compliance/shared:_buildClauseConformity#3', e, [])),
        complianceStore.getScoreHistory(orgId, 365).catch((e) => fallback('routes/compliance/shared:_buildClauseConformity#4', e, [])),
        complianceStore.getSettings(orgId).catch((e) => fallback('routes/compliance/shared:_buildClauseConformity#5', e, {})),
    ]);
    const published = docs.filter(d => d.status === 'published');
    /**
     * @param {string} slug
     */
    const doc = (slug) => published.find(d => d.slug === slug) || null;
    const lastRun = latest.length ? latest.reduce((/** @type {number} */ m, /** @type {{ run_at: number; }} */ r) => (r.run_at > m ? r.run_at : m), latest[0].run_at) : null;
    const operatingSince = history.length ? history[0].captured_at : null;
    const isoResults = latest.filter((/** @type {{ regulation: string; }} */ r) => r.regulation === 'ISO27001');

    // ISMS process stores land later in the ISO build; read them lazily so
    // this statement upgrades itself the moment they exist.
    let risks = [], audits = [], reviews = [], ncs = [];
    try { risks = await require('../../stores/riskStore').listRisks(orgId); } catch (err) { fallback('routes/compliance/shared:_buildClauseConformity#6', err); /* not shipped yet */ }
    try {
        const auditStore = require('../../stores/isoAuditStore');
        audits = await auditStore.listAudits(orgId);
        reviews = await auditStore.listReviews(orgId);
        ncs = await auditStore.listNonconformities(orgId);
    } catch (err) { fallback('routes/compliance/shared:_buildClauseConformity#7', err); /* not shipped yet */ }

    /**
     * @param {string | number | Date} d
     */
    const fmtDate = (d) => (d ? new Date(d).toISOString().slice(0, 10) : null);
    const clauses = [];
    const infosec = doc('information-security-policy');
    clauses.push({
        clause: '4', title: 'Context of the organisation',
        status: infosec ? 'partial' : 'not_recorded',
        evidence: infosec ? [`Scope and context described in the published Information Security Policy (v${infosec.current_version}).`] : [],
        gap: infosec ? 'Interested-parties analysis is maintained outside the tool.' : 'No published Information Security Policy yet.',
    });
    clauses.push({
        clause: '5', title: 'Leadership',
        status: infosec && infosec.owner_user_id ? 'in_place' : infosec ? 'partial' : 'not_recorded',
        evidence: [
            infosec ? `Information Security Policy published (v${infosec.current_version}, sha256-versioned).` : null,
            settings?.dpo_name ? `Privacy/security officer appointed: ${settings.dpo_name}.` : null,
        ].filter(Boolean),
        gap: infosec?.owner_user_id ? null : 'Assign a named owner to the Information Security Policy.',
    });
    const riskDoc = doc('risk-management');
    clauses.push({
        clause: '6', title: 'Planning (risk & opportunity, SoA, objectives)',
        status: (riskDoc && soaStats?.approved > 0 && risks.length) ? 'in_place'
            : (riskDoc || soaStats?.total > 0) ? 'partial' : 'not_recorded',
        evidence: [
            riskDoc ? `Risk methodology published (v${riskDoc.current_version}).` : null,
            soaStats?.total ? `Statement of Applicability: ${soaStats.approved}/${soaStats.total} rows approved, ${soaStats.excluded} excluded with justification.` : null,
            risks.length ? `Risk register: ${risks.length} risk(s) recorded with treatments.` : null,
        ].filter(Boolean),
        gap: risks.length ? null : 'Risk register not yet recorded in the tool.',
    });
    const totalAcks = published.reduce((s, d) => s + (d.ack_count || 0), 0);
    clauses.push({
        clause: '7', title: 'Support (awareness, competence, documented information)',
        status: published.length ? (totalAcks > 0 ? 'in_place' : 'partial') : 'not_recorded',
        evidence: [
            published.length ? `${published.length} controlled documents published with sha256-versioned history.` : null,
            totalAcks > 0 ? `${totalAcks} member acknowledgement(s) recorded against exact document versions.` : null,
        ].filter(Boolean),
        gap: totalAcks > 0 ? 'Competence records beyond acknowledgements are maintained per person.' : 'No member acknowledgements recorded yet.',
    });
    clauses.push({
        clause: '8', title: 'Operation',
        status: lastRun ? 'in_place' : 'not_recorded',
        evidence: [
            lastRun ? `Automated control checks operating — last full run ${fmtDate(lastRun)}.` : null,
            isoResults.length ? `${isoResults.length} ISO control check result(s) on record with hash-chained evidence.` : null,
        ].filter(Boolean),
        gap: lastRun ? null : 'No check runs recorded yet.',
    });
    clauses.push({
        clause: '9', title: 'Performance evaluation (monitoring, internal audit, management review)',
        status: (audits.length && reviews.length) ? 'in_place' : history.length ? 'partial' : 'not_recorded',
        evidence: [
            operatingSince ? `Continuous monitoring with score snapshots since ${fmtDate(operatingSince)} (${history.length} data points).` : null,
            audits.length ? `${audits.length} internal audit(s) recorded.` : null,
            reviews.length ? `${reviews.length} management review(s) recorded.` : null,
        ].filter(Boolean),
        gap: audits.length && reviews.length ? null : 'Internal audit and/or management review not yet recorded in the tool.',
    });
    clauses.push({
        clause: '10', title: 'Improvement (nonconformity & corrective action)',
        status: ncs.length ? 'in_place' : 'not_recorded',
        evidence: ncs.length ? [`${ncs.length} nonconformity record(s) with corrective-action tracking.`] : [],
        gap: ncs.length ? null : 'Nonconformity register not yet recorded in the tool.',
    });
    return clauses;
}

function _recordSoaEvidence(orgId, subjectId, payload) {
    return complianceStore.addEvidence({
        organization_id: orgId,
        check_id: null,
        subject_type: 'soa',
        subject_id: String(subjectId),
        hash: crypto.createHash('sha256').update(JSON.stringify(payload || {})).digest('hex'),
        payload,
    });
}

/**
 * A record the store found in the caller's organisation, or the 404 of an
 * unknown id: the ISO process stores answer null for an id that is not in the
 * organisation, and a 200 with `null` would read as a write that landed.
 * @template T
 * @param {T | null | undefined} row
 * @returns {T}
 */
function orNotFound(row) {
    if (row == null) throw new HttpError(404, 'not_found', 'There is no such record in your organisation.');
    return row;
}

function _riskStore() { return require('../../stores/riskStore'); }
function _auditStore() { return require('../../stores/isoAuditStore'); }
function _obligationStore() { return require('../../stores/isoObligationStore'); }

/**
 * The latest of some stamps, or null. By instant: the stamps are Dates, and a
 * plain sort() orders their text, which starts with the name of the weekday.
 * @param {Array<Date | string | null | undefined>} stamps
 */
function latestOf(stamps) {
    /** @type {Date | string | null} */
    let latest = null;
    for (const s of stamps) {
        if (s && (latest === null || new Date(s).getTime() > new Date(latest).getTime())) latest = s;
    }
    return latest;
}

module.exports = {
    resolveOrgId,
    resolveOrgIdStrict,
    requireOrgId,
    REGULATION_KEY,
    computeVerificationSummary,
    checksByFrameworkRef,
    activeResultsFilter, readActiveRegulations,
    _isoChecksByControl,
    _buildClauseConformity,
    _recordSoaEvidence,
    _riskStore,
    _auditStore,
    _obligationStore,
    latestOf,
    orNotFound,
};
