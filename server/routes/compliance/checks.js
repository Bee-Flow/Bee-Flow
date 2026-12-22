// @typecheck
/**
 * Compliance — the check surface: the per-check table the UI renders, one
 * check's history, manual runs (all / one) and the auto-fix trigger.
 *
 * Rows are filtered to the org's ACTIVE frameworks (frameworkPolicy): a
 * disabled framework's checks are neither run nor shown, a locked one is shown
 * locked on the frameworks page — never here. `?framework=<id>` narrows the
 * list to every check that counts for that framework, including checks whose
 * home is elsewhere but carry a secondary mapping (a GDPR Art. 33 check also
 * counts for ISO A.5.24). Custom-framework rows come from
 * customFrameworkStore when the store is present and the org has the
 * capability.
 */

const express = require('express');
const { HttpError } = require('../../core/http/errors');
const router = express.Router();

const complianceStore = require('../../stores/complianceStore');
const runner = require('../../compliance/runner');
const { controlScope } = require('./controlsAccess');
const { includesCheck, includesMeasurement, isCurrent } = require('../../compliance/selection');
const registry = require('../../compliance/registry');
const frameworks = require('../../compliance/frameworks');
const { computeScore, scoresByFramework, scoreNumbers, SEVERITY_WEIGHT } = require('../../compliance/score');
const { requireAuth, requirePermission } = require('../../auth/permissions');
const { resolveOrgId, readActiveRegulations, readLicensedRegulations } = require('./shared');
const findingState = require('../../compliance/findingState');
const { makeFindingStateRouter } = require('./findingStates');
const { SECURITY_TXT_CHECK, isSecurityTxtPolicyOrg, canFixSecurityTxt } = require('../../compliance/securityTxtPolicy');
const { FrameworkAccessError } = require('./frameworkAccess');
const { verificationOf } = require('../../compliance/verification');

function availableAutoFix(orgId, def, active) {
    if (def.id === SECURITY_TXT_CHECK && !canFixSecurityTxt(orgId, active)) return null;
    return def.autoFixId || null;
}

function _customStore() {
    try { return require('../../stores/customFrameworkStore'); } catch { return null; }
}

function resultFields(result) {
    return {
        status: result?.status || 'pending',
        details: result?.details || null,
        evidence: result?.evidence || null,
        run_at: result?.run_at || null,
    };
}

function _rowFromDef(orgId, def, r, active, states = null) {
    const state = r && states ? findingState.stateFor(states, { ...r, check_id: def.id }) : null;
    return {
        check_id: def.id,
        regulation: def.regulation,
        framework_id: frameworks.frameworkIdOf(def.regulation),
        frameworks: Array.isArray(def.frameworks) ? def.frameworks : [],
        in_force_since: def.in_force_since ?? frameworks.inForceSince(def.regulation, def.article),
        article: def.article,
        severity: def.severity,
        weight: SEVERITY_WEIGHT[def.severity] || 1,
        scope: def.scope,
        verification: def.verification || 'automated',
        scope_id: r?.scope_id || null,
        titleKey: def.titleKey,
        descriptionKey: def.descriptionKey,
        remediationKey: def.remediationKey,
        remediationLink: def.remediationLink || null,
        autoFixId: availableAutoFix(orgId, def, active),
        ...resultFields(r),
        // An admin's decision about this finding (acknowledged / accepted
        // risk / snoozed), with `active` false once it no longer holds.
        finding_state: state ? findingState.publicState(state, { ...r, check_id: def.id }, def) : null,
    };
}

// Does `def` count for framework `fwId`? Home regulation or any secondary tag.
function _countsFor(def, fwId) {
    if (!fwId) return true;
    const reg = frameworks.regulationOf(fwId);
    if (!reg) return false;
    if (def.regulation === reg) return true;
    return Array.isArray(def.frameworks) && def.frameworks.some(f => f.regulation === reg || f.framework_id === fwId);
}

function customCheckRow(fw, fwId, chk, checkId, result) {
    return {
        check_id: checkId,
        regulation: frameworks.CUSTOM_REGULATION,
        framework_id: fwId,
        framework_code: fw.code,
        frameworks: [{ regulation: frameworks.CUSTOM_REGULATION, ref: chk.ref, framework_id: fwId, in_force_since: null }],
        in_force_since: null,
        article: chk.ref,
        severity: chk.severity || 'medium',
        weight: SEVERITY_WEIGHT[chk.severity] || 1,
        scope: 'global',
        verification: result ? verificationOf(result) ?? 'unknown' : chk.mapped_check_id ? 'unknown' : 'attestation',
        scope_id: null,
        title: chk.title,
        description: chk.description || null,
        evidence_required: !!chk.evidence_required,
        mapped_check_id: chk.mapped_check_id || null,
        remediationLink: null,
        autoFixId: null,
        ...resultFields(result),
    };
}

// Rows for the org's custom frameworks: one per custom check, status from the
// persisted CUSTOM result row when present (the custom runner writes them via
// recordCheckResult), else 'pending'.
async function _customRows(orgId, latest, onlyFrameworkId) {
    const store = _customStore();
    if (!store || typeof store.listFrameworks !== 'function') return [];
    let fws;
    try { fws = await store.listFrameworks(orgId, { includeArchived: false }); } catch { return []; }
    const rows = [];
    for (const fw of fws || []) {
        const fwId = `custom:${fw.id}`;
        if (onlyFrameworkId && onlyFrameworkId !== fwId) continue;
        if (fw.status && fw.status !== 'active') continue;
        let checks = [];
        try { checks = await store.listChecks(orgId, fw.id); } catch { checks = []; }
        for (const chk of checks || []) {
            const checkId = store.customCheckId(fw.code, chk.ref);
            const r = latest.find(x => x.check_id === checkId) || null;
            rows.push(customCheckRow(fw, fwId, chk, checkId, r));
        }
    }
    return rows;
}

/**
 * Project checks name their subjects by id only. The admin reading the table
 * gets the CURRENT names of the org's projects those rows refer to, resolved
 * here at read time (compliance/projects/projectNames.js) and never stored. A
 * lookup that fails leaves the rows as they are — ids, never an error.
 */
async function _annotateProjectNames(orgId, rows) {
    const { projectIdsOfRow, projectNames } = require('../../compliance/projects/projectNames');
    const ids = new Set();
    for (const r of rows) for (const id of projectIdsOfRow(r)) ids.add(id);
    if (!ids.size) return;
    let names = {};
    try { names = await projectNames(orgId, ids); } catch { return; }
    for (const r of rows) {
        const mine = {};
        for (const id of projectIdsOfRow(r)) if (names[id] != null) mine[id] = names[id];
        if (Object.keys(mine).length) r.project_names = mine;
    }
}

const { validate } = require('../../core/http/validate');
const { z, typeError } = require('../../utils/zod');
const { fallback, bestEffort } = require('../../utils/bestEffort');

const FRAMEWORK_TEXT = 'framework must be a framework id.';
/** `?framwork=gdpr` must not drop the filter and answer with every framework's checks. */
const ChecksQuery = z.object({
    framework: z.string({ error: typeError({ invalid: FRAMEWORK_TEXT }) }).max(120, 'framework is at most 120 characters.').optional(),
}).strict();

// What an auto-fix takes: the one subject a per-source check fixes (a project,
// a file), or nothing for a check that fixes the whole organisation. Every fix
// in compliance/checks reads `subjectId` and the `actorId` this route sets from
// the session; a fix that needs a new option names it here.
const { bodyOf, worded } = require('../../core/http/schemaParts');
const AutoFixBody = bodyOf({
    subjectId: worded('subjectId is the id of the subject to fix.').nullish(),
}, 'An auto-fix');
const RunBody = bodyOf({}, 'Running checks'); // the check, or all of them, is in the path
// `/checks` keeps its own `unknown_framework` 400, which already names the
// value it refused.

// ───────────────── Checks ─────────────────

router.get('/checks', requireAuth, requirePermission('admin_compliance'), validate({ query: ChecksQuery }), async (req, res) => {
    const orgId = await resolveOrgId(req);
    const fwParam = typeof req.query.framework === 'string' && req.query.framework ? req.query.framework : null;
    if (fwParam && !frameworks.byId(fwParam) && !frameworks.isCustomId(fwParam)) {
        return res.status(400).json({ error: 'unknown_framework', framework: fwParam });
    }
    const [latest, active, stateRows] = await Promise.all([
        complianceStore.getLatestPerCheck(orgId, { onlyCurrent: true }),
        readActiveRegulations(orgId, { req }),
        // Decisions are an annotation: unreadable → the table still renders.
        typeof complianceStore.listFindingStates === 'function'
            ? complianceStore.listFindingStates(orgId).catch((e) => fallback('routes/compliance/checks:anon', e, []))
            : [],
    ]);
    if (fwParam && !active.has(frameworks.regulationOf(fwParam))) return res.json([]);
    const states = findingState.indexStates(stateRows);
    const currentRows = latest.filter(row => isCurrent(row, registry.get(row.check_id) || row, active));
    const rows = builtinRows(orgId, currentRows, active, fwParam, states);
    if (active.has(frameworks.CUSTOM_REGULATION) && (!fwParam || frameworks.isCustomId(fwParam))) {
        rows.push(...await _customRows(orgId, currentRows, fwParam));
    }
    await _annotateProjectNames(orgId, rows);
    res.json(rows);
});

function builtinRows(orgId, currentRows, active, fwParam, states) {
    // The definition below owns the regulation, including a moved check's
    // older rows. Group once instead of rescanning every subject for each id.
    const byCheck = new Map();
    for (const result of currentRows) {
        const group = byCheck.get(result.check_id) || [];
        group.push(result);
        byCheck.set(result.check_id, group);
    }
    const rows = [];

    // For global checks: one row per check def.
    // For per-source checks: one row per latest result so the UI can show each subject.
    for (const def of registry.getAll()) {
        if (!includesCheck(def, active)) continue;
        if (!_countsFor(def, fwParam)) continue;
        const matches = byCheck.get(def.id) || [];
        if (def.scope === 'per-source' && matches.length > 0) {
            // A retired slot (its subject no longer exists) is history, not a row.
            for (const r of matches) {
                if (r.evidence && r.evidence.retired === true) continue;
                rows.push(_rowFromDef(orgId, def, r, active, states));
            }
        } else {
            rows.push(_rowFromDef(orgId, def, matches[0], active, states));
        }
    }
    return rows;
}

/**
 * `?scope_id=` narrows a per-source check's history to one subject's slot
 * (one agent, one automation): the expanded row of the DPIA check for one
 * agent must not list another agent's runs. Without it every slot comes back.
 */
const HistoryQuery = z.object({
    scope_id: z.string({ error: typeError({ invalid: 'scope_id must be a subject id.' }) })
        .min(1, 'scope_id must not be empty.')
        .max(200, 'scope_id is at most 200 characters.')
        .optional(),
}).strict();

router.get('/checks/:id/history', requireAuth, requirePermission('admin_compliance'), validate({ query: HistoryQuery }), async (req, res) => {
    const orgId = await resolveOrgId(req);
    const licensed = await readLicensedRegulations(orgId, { req });
    const check = registry.get(req.params.id);
    if (check && !includesCheck(check, licensed)) return res.json([]);
    const scopeId = typeof req.query.scope_id === 'string' ? req.query.scope_id : null;
    const rows = scopeId
        ? await complianceStore.getCheckHistory(orgId, req.params.id, 100, { scopeId })
        : await complianceStore.getCheckHistory(orgId, req.params.id, 100);
    res.json(rows.filter(row => includesMeasurement(row, check || row, licensed)).map(row => ({
        ...row,
        measured_regulations: row.measured_regulations?.filter(reg => licensed.has(reg)) ?? null,
    })));
});

router.post('/checks/run', requireAuth, requirePermission('admin_compliance'), validate({ body: RunBody }), async (req, res, next) => {
    try {
        const orgId = await resolveOrgId(req);
        const active = await readActiveRegulations(orgId, { req });
        if (!active.size) return res.status(409).json({ error: 'framework_disabled' });
        const results = await runner.runAll(orgId, { runType: 'manual', req });
        const visible = results.filter(r => includesCheck(registry.get(r.check_id) || r, active));
        const scores = scoreNumbers(scoresByFramework(visible, active));
        res.json({ ran: visible.length, score: computeScore(visible), scores });
    } catch (e) {
        if (e && e.status && e.body) return res.status(e.status).json(e.body);
        next(e);
    }
});

router.post('/checks/:id/run', requireAuth, requirePermission('admin_compliance'), validate({ body: RunBody }), async (req, res, next) => {
    try {
        const orgId = await resolveOrgId(req);
        const result = await runner.runOne(orgId, req.params.id, { req });
        res.json(result);
    } catch (e) {
        // FrameworkDisabledError (409 framework_disabled) and friends carry
        // their own status + body; everything else is a plain 500.
        if (e && e.status && e.body) return res.status(e.status).json(e.body);
        next(e);
    }
});

/** @param {import('express').Request} req @param {string} orgId */
async function autoFixRefusal(req, orgId) {
    if (req.params.id === SECURITY_TXT_CHECK) {
        if (!isSecurityTxtPolicyOrg(orgId)) return { status: 403, error: 'security_txt_host_required' };
        if (!(await readLicensedRegulations(orgId, { req })).has('CRA')) throw new FrameworkAccessError('CRA');
    }
    if (req.params.id !== 'GDPR-Art35-project-ai-participation') return null;
    const scope = await controlScope(req);
    if (!scope?.canManage || scope.orgId !== orgId) return { status: 403, error: 'forbidden' };
    if (!req.body.subjectId?.startsWith('project_chat:')) return { status: 400, error: 'chat_subject_required' };
    return null;
}

router.post('/checks/:id/auto-fix', requireAuth, requirePermission('admin_compliance'), validate({ body: AutoFixBody }), async (req, res) => {
    try {
        const orgId = await resolveOrgId(req);
        const actorId = req.session?.user?.id || null;
        const refusal = await autoFixRefusal(req, orgId);
        if (refusal) return res.status(refusal.status).json({ error: refusal.error });
        const result = await runner.autoFix(orgId, req.params.id, { ...req.body, actorId }, req);
        // Re-run the check so the UI shows the fresh result.
        await runner.runOne(orgId, req.params.id, { req }).catch((e) => bestEffort('routes/compliance/checks:anon#2', e));
        res.json({ ok: true, result });
    } catch (e) {
        if (e && e.status && e.body) return res.status(e.status).json(e.body);
        throw new HttpError(400, 'bad_request', /** @type {Error} */ (e).message);
    }
});

// POST /checks/:id/state — acknowledge / accept / snooze / re-open a finding.
router.use(makeFindingStateRouter());

module.exports = router;
