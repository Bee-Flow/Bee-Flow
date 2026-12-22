// @typecheck
/**
 * Compliance — EU AI Act classification register.
 *
 *   GET /ai-act/assessments                 newest attestation per target (+ title,
 *                                           target_state live | trashed | gone)
 *   GET /ai-act/assessments/:kind/:id       stored snapshot + history (404 outside the org)
 *   GET /ai-act/assessments/:kind/:id/signals   signals recomputed live
 *   PUT /ai-act/assessments/:kind/:id       { answers } → new row, evidence, event
 *
 * kind ∈ {automation, agent}. Org membership is checked per kind before any
 * read or write: agents on agents.organization_id, automations through the
 * COALESCE(a.organization_id, u."organizationId") join forms.js uses (both
 * live in compliance/aiAct/signals.js so the route and the checks agree).
 *
 * The org is resolved STRICTLY: an account without an organisation gets a 403,
 * never the 'default' bucket (that would let it attest another org's automations).
 *
 * The evidence row is built from an explicit allow-list — target kind/id,
 * outcome, actor id, attested_at. No prompts, no answers, no titles, no names
 * (BFSF-441): the register row itself holds the answers; the chain only proves
 * that an attestation happened. The writing lives in compliance/aiAct/attest.js,
 * shared with the automation's own AI Act check (routes/automation/aiAct.js,
 * the automation's owner and editors), so both places record the same thing.
 */

const express = require('express');
const { validate } = require('../../core/http/validate');
const { z, typeError } = require('../../utils/zod');

// ── What a caller may send ────────────────────────────────────
//
// `AssessmentBody` is `.strict()` around one deliberately open field. The
// questionnaire lives in `answers` and grows with the ladder, so that object
// stays open and `assess.assess` owns its vocabulary — but the key itself was
// the trap: `answer` instead of `answers` was dropped, `assess` then ran on an
// empty questionnaire, and the outcome it computed from the live signals alone
// was attested, written to the evidence chain and answered 200 as if the
// admin's answers had been recorded.
const router = express.Router();

const aiActAssessmentStore = require('../../stores/aiActAssessmentStore');
const signals = require('../../compliance/aiAct/signals');
const assess = require('../../core/aiAct/assess');
const { attest } = require('../../compliance/aiAct/attest');
const { requireAuth, requirePermission } = require('../../auth/permissions');
const { requireOrgId, resolveOrgIdStrict } = require('./shared');
const { frameworkLicenceGuard } = require('./frameworkAccess');

const guard = [requireAuth, requirePermission('admin_compliance'), frameworkLicenceGuard('AIA', resolveOrgIdStrict)];

const KINDS = new Set(['automation', 'agent']);
const ID_RE = /^[A-Za-z0-9._:@-]{1,160}$/;

/**
 * @param {import('express').Request} req
 * @param {import('express').Response} res
 */
function _target(req, res) {
    const kind = /** @type {'automation' | 'agent'} */ (String(req.params.kind || ''));
    const id = String(req.params.id || '');
    if (!KINDS.has(kind)) { res.status(400).json({ error: 'invalid_kind', allowed: [...KINDS] }); return null; }
    if (!ID_RE.test(id)) { res.status(400).json({ error: 'invalid_target_id' }); return null; }
    return { kind, id };
}

/**
 * The org-scoped row for the target, or null. Titles only.
 * @param {string} orgId
 * @param {string} kind
 * @param {string} id
 */
async function _loadTarget(orgId, kind, id) {
    return kind === 'agent' ? signals.loadAgent(orgId, id) : signals.loadAutomation(orgId, id);
}

/**
 * @param {string} orgId
 * @param {string} kind
 * @param {string} id
 */
async function _liveSignals(orgId, kind, id) {
    return kind === 'agent' ? signals.signalsForAgent(orgId, id) : signals.signalsForAutomation(orgId, id);
}

/**
 * @param {string} kind
 * @param {Record<string, any> | null} row
 */
function _titleOf(kind, row) {
    if (!row) return null;
    return kind === 'agent' ? (row.name || null) : (row.title || null);
}

/** @param {Record<string, any> | null} row */
function _publicRow(row) {
    if (!row) return null;
    return {
        id: row.id,
        target_kind: row.target_kind,
        target_id: row.target_id,
        signals: row.signals || {},
        answers: row.answers || {},
        outcome: row.outcome,
        attested_by: row.attested_by || null,
        attested_at: row.attested_at,
        expires_at: row.expires_at || null,
        current: aiActAssessmentStore.isCurrent(row),
    };
}

/** The questionnaire is `assess`'s own vocabulary; the key around it is not. */
const AssessmentBody = z.preprocess((v) => (v === undefined || v === null ? {} : v), z.object({
    answers: z.record(z.string(), z.unknown(), { error: typeError({ invalid: 'answers is a JSON object.' }) }).optional(),
}).strict());

router.get('/ai-act/assessments', ...guard, async (/** @type {import('express').Request} */ req, /** @type {import('express').Response} */ res) => {
    const orgId = await requireOrgId(req, res);
    if (!orgId) return;
    // Every assessed target, removed ones included: the register offers them
    // behind its "Removed" filter. `target_state` (live | trashed | gone) says
    // which; a gone target has no title, and the client never shows its id.
    const rows = await aiActAssessmentStore.listForOrg(orgId, { includeRemoved: true });
    const targets = await signals.targetsFor(orgId, rows);
    res.json(rows.map(r => {
        const info = (targets[/** @type {'automation' | 'agent'} */ (r.target_kind)] || {})[String(r.target_id)];
        return _registerRow(r, info);
    }));
});

/**
 * One row of the register list — allow-listed.
 * @param {Record<string, any>} r
 * @param {{ title: string | null, state: string } | undefined} info
 */
function _registerRow(r, info) {
    return {
        target_kind: r.target_kind,
        target_id: r.target_id,
        title: info?.title ?? null,
        target_state: info?.state ?? 'gone',
        outcome: r.outcome,
        attested_by: r.attested_by || null,
        attested_at: r.attested_at,
        expires_at: r.expires_at || null,
        current: aiActAssessmentStore.isCurrent(r),
    };
}

router.get('/ai-act/assessments/:kind/:id/signals', ...guard, async (/** @type {import('express').Request} */ req, /** @type {import('express').Response} */ res) => {
    const orgId = await requireOrgId(req, res);
    if (!orgId) return;
    const t = _target(req, res);
    if (!t) return;
    const live = await _liveSignals(orgId, t.kind, t.id);
    if (!live) return res.status(404).json({ error: 'target_not_found' });
    res.json(live);
});

router.get('/ai-act/assessments/:kind/:id', ...guard, async (/** @type {import('express').Request} */ req, /** @type {import('express').Response} */ res) => {
    const orgId = await requireOrgId(req, res);
    if (!orgId) return;
    const t = _target(req, res);
    if (!t) return;
    const target = await _loadTarget(orgId, t.kind, t.id);
    if (!target) return res.status(404).json({ error: 'target_not_found' });
    const latest = await aiActAssessmentStore.getLatest(orgId, t.kind, t.id);
    const history = await aiActAssessmentStore.listHistory(orgId, t.kind, t.id, { limit: 20 });
    if (!latest) {
        // Never assessed: hand the drawer the live signals so the questionnaire
        // opens pre-filled; outcome stays null until the admin attests.
        const live = await _liveSignals(orgId, t.kind, t.id);
        return res.json({
            target_kind: t.kind, target_id: t.id, title: _titleOf(t.kind, target),
            signals: live || {}, answers: null, outcome: null,
            attested_by: null, attested_at: null, expires_at: null, current: false,
            open_duties: assess.openDuties(live || {}, {}),
            history: [],
        });
    }
    const row = _publicRow(latest);
    res.json({
        ...row,
        title: _titleOf(t.kind, target),
        open_duties: assess.openDuties(row.signals, row.answers),
        history: history.map(_publicRow),
    });
});

router.put('/ai-act/assessments/:kind/:id', ...guard, validate({ body: AssessmentBody }), async (/** @type {import('express').Request} */ req, /** @type {import('express').Response} */ res) => {
    const orgId = await requireOrgId(req, res);
    if (!orgId) return;
    const t = _target(req, res);
    if (!t) return;
    const body = req.body;
    const target = await _loadTarget(orgId, t.kind, t.id);
    if (!target) return res.status(404).json({ error: 'target_not_found' });

    const live = await _liveSignals(orgId, t.kind, t.id);
    const actorId = req.session?.user?.id || null;
    const { row, result } = await attest({
        orgId, kind: t.kind, id: t.id, signals: live || {}, answers: body.answers || {}, actorId,
    });

    res.json({ ...(_publicRow(row) || {}), title: _titleOf(t.kind, target), open_duties: /** @type {{ open_duties?: unknown }} */ (result).open_duties });
});

module.exports = router;
