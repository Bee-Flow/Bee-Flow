// @typecheck
/**
 * Compliance — the framework catalogue as this org sees it, and the three
 * per-framework mutations.
 *
 *   GET  /frameworks                    → { frameworks:[…], custom:[…] }
 *   POST /frameworks/:id/enable         → 200 { framework } · 400 framework_core|unknown_framework
 *                                         · 403 feature_locked|feature_disabled (requireCapability's bodies)
 *   POST /frameworks/:id/disable        → 200 { framework } · 400 framework_core
 *   POST /frameworks/:id/relevance      → { relevance:'relevant'|'not_relevant'|'unknown', note? } → 200 { framework }
 *
 * The catalogue (compliance/frameworks.js) is static; frameworkPolicy adds the
 * org's enabled/locked/relevance state; the scores come from the latest check
 * rows of ACTIVE frameworks (a candidate never carries a score — it has no
 * results). A locked framework is returned locked, never hidden.
 *
 * Enable = `frameworkPolicy.setEnabled` (which emits FRAMEWORK_ENABLED by
 * string) → `runner.runFramework` awaited here so the response carries the
 * first score → evidence row `subject_type:'framework'` (allow-listed payload:
 * ids and timestamps, no personal data beyond the actor's user id, which is
 * the audit trail's own subject) → counts + calendar memo invalidated.
 *
 * The per-framework capability is enforced INSIDE the policy (locked → 403),
 * never as a separate mount — a Community org must still be able to see the
 * catalogue with the locks on it.
 */

'use strict';

const express = require('express');
const { validate } = require('../../core/http/validate');
const { z, typeError } = require('../../utils/zod');

// The note is the justification an auditor reads beside a "not relevant"
// decision, and it was the second key in a body nobody checked: `notes`
// instead of `note` was dropped, and the evidence row recorded the decision
// with no reason at all — under a 200 carrying the updated framework.
// No .max() on the note: the route truncates at 500 and the evidence row
// records the truncated text, which frameworks.test.js pins. Refusing a long
// note instead would change a contract no caller asked to have changed.
const NoteBody = z.preprocess((v) => (v === undefined || v === null ? {} : v), z.object({
    // The route answers a wrong VALUE with invalid_relevance, which lists them.
    relevance: z.string({ error: typeError({ invalid: 'relevance must be text.' }) }).optional(),
    note: z.string({ error: typeError({ invalid: 'note must be text.' }) }).nullish(),
}).strict());

/** The enable and disable buttons post nothing and read nothing. */
const NoBody = z.preprocess((v) => (v === undefined || v === null ? {} : v), z.object({}).strict());
const log = require('../../telemetry/log');
const router = express.Router();

const complianceStore = require('../../stores/complianceStore');
const registry = require('../../compliance/registry');
const frameworks = require('../../compliance/frameworks');
const frameworkPolicy = require('../../compliance/frameworkPolicy');
const calendar = require('../../compliance/calendar');
const runner = require('../../compliance/runner');
const { scoresByFramework, computeScore } = require('../../compliance/score');
const { requireAuth, requirePermission } = require('../../auth/permissions');
const { requireOrgId } = require('./shared');
const { bestEffort, fallback } = require('../../utils/bestEffort');

const RECENTLY_IN_FORCE_DAYS = 60;

const { controlScope } = require('./controlsAccess');
const { includesCheck, isCurrent } = require('../../compliance/selection');

/** @param {import('../../compliance/selection').Selection} activeRegs */
function _activeRowsFilter(latest, activeRegs) {
    return (latest || []).filter(r => isCurrent(r, registry.get(r.check_id) || r, activeRegs));
}

function _customStore() {
    try { return require('../../stores/customFrameworkStore'); } catch { return null; }
}
/**
 * @param {string | number | null} orgId
 */
function _invalidateCounts(orgId) {
    try { require('./counts').invalidate(orgId); } catch (err) { bestEffort('routes/compliance/frameworks:_invalidateCounts', err); /* not mounted */ }
}

/**
 * @param {number} nowMs
 */
function _recentlyInForce(fw, nowMs) {
    if (!fw?.in_force_since) return false;
    const since = new Date(fw.in_force_since).getTime();
    return since <= nowMs && nowMs - since <= RECENTLY_IN_FORCE_DAYS * 24 * 3600 * 1000;
}

function machineryAffects(latest) {
    // The Art. 3 detector's latest row carries the derived relevance.
    const row = (latest || []).find(r => r.check_id === 'MACHINERY-Art3-industrial-detection');
    const ev = row?.evidence && typeof row.evidence === 'object' ? row.evidence : null;
    if (!ev) return null;
    // Prefer the stored count to the slimmed list of matches.
    const n = ev.match_count ?? (Array.isArray(ev.matches) ? ev.matches.length : ev.matches) ?? ev.detections ?? ev.count;
    return { detections: Number(n) || 0, derived_relevance: ev.derived_relevance || null };
}

// "Affects you" per framework: the counts the candidate card shows. Only the
// frameworks with something cheap and honest to count; the rest is null.
/**
 * @param {string} fwId
 * @param {string} orgId
 */
async function _affects(fwId, orgId, latest, state) {
    if (!state || state.locked) return null;
    if (fwId === 'aia') return calendar.affectsCounts('marking', orgId);
    if (fwId === 'eaa') return calendar.affectsCounts('a11y', orgId);
    if (fwId === 'machinery') return machineryAffects(latest);
    return null;
}

function catalogueFields(fw, nowMs) {
    return {
        id: fw.id,
        regulation: fw.regulation,
        name_key: fw.name_key,
        regulation_code: fw.regulation_code,
        in_force_since: fw.in_force_since || null,
        in_force_from: fw.in_force_from || null,
        phases: fw.phases || [],
        sources: fw.sources || [],
        legal_review: frameworks.legalReview(fw, nowMs),
        description_key: fw.description_key,
        affects_key: fw.affects_key,
        registers: fw.registers || [],
        recently_in_force: _recentlyInForce(fw, nowMs),
    };
}

/** @param {string | null} machineryRelevance */
function visibleRelevance(fw, state, machineryRelevance) {
    if (state?.locked) return null;
    const relevance = state?.relevance || 'unknown';
    return fw.id === 'machinery' && relevance === 'unknown' && machineryRelevance ? machineryRelevance : relevance;
}

/**
 * The catalogue entry + the org's state + score, the shape PLAN §1.2 names.
 * `scores` is the scoresByFramework map over the ACTIVE rows (may be {}).
 * `activeRegs` (Set of regulation codes) makes `checks_count` count what would
 * run: the framework's home checks plus the tagged checks whose home framework
 * is active — for a candidate framework too.
 * @param {number} nowMs
 * @param {string | null} machineryRelevance
 * @param {Set<string | null>} activeRegs
 */
function serialize(fw, state, scores, calendarCounts, nowMs, affects, machineryRelevance, activeRegs) {
    const active = activeRegs.has(fw.regulation);
    const s = active ? (scores[fw.id] || null) : null;
    return {
        ...catalogueFields(fw, nowMs),
        affects,
        checks_count: registry.getByFramework(fw.regulation)
            .filter(c => c.regulation === fw.regulation || includesCheck(c, activeRegs)).length,
        calendar_count: calendarCounts[fw.id] || 0,
        enabled: !state?.locked && !!state?.enabled,
        active,
        core: !!fw.core,
        locked: state?.locked || null,
        lock: state?.lock || null,
        relevance: visibleRelevance(fw, state, machineryRelevance),
        relevance_gate: !!fw.relevance_gate,
        score: s ? s.score : null,
        score_detail: s,
    };
}

/**
 * @param {string} orgId
 * @param {string} id
 */
async function _buildOne(orgId, id, /** @type {import('express').Request} */ req) {
    const [policy, latest, activeRegs] = await Promise.all([
        frameworkPolicy.resolve(orgId, { req }),
        complianceStore.getLatestPerCheck(orgId, { onlyCurrent: true }).catch((e) => fallback('routes/compliance/frameworks:_buildOne', e, [])),
        frameworkPolicy.activeRegulations(orgId, { req }),
    ]);
    const state = policy.find(p => p.id === id) || null;
    const fw = frameworks.byId(id);
    // scoresByFramework's second argument is a Set of REGULATION CODES.
    const scores = scoresByFramework(_activeRowsFilter(latest, activeRegs), activeRegs);
    return serialize(fw, state, scores, calendar.countByFramework(), Date.now(), await _affects(id, orgId, _activeRowsFilter(latest, activeRegs), state), null, activeRegs);
}

/**
 * @param {string} orgId
 */
async function _customList(orgId, latest, /** @type {import('express').Request} */ req) {
    const store = _customStore();
    if (!store) return [];
    let unlocked = false;
    try { unlocked = await frameworkPolicy.customUnlocked(orgId, { req }); } catch { unlocked = false; }
    if (!unlocked) return [];
    let fws = [];
    try { fws = await store.listFrameworks(orgId, { includeArchived: false }); } catch { return []; }
    return (fws || []).map(fw => {
        const rows = (latest || []).filter(r => r.regulation === frameworks.CUSTOM_REGULATION && r.framework_code === fw.code);
        const s = rows.length ? computeScore(rows) : null;
        return {
            id: `custom:${fw.id}`,
            custom_id: fw.id,
            code: fw.code,
            name: fw.name,
            reference: fw.reference || null,
            description: fw.description || null,
            status: fw.status || 'draft',
            attestation_valid_months: fw.attestation_valid_months ?? 12,
            checks_count: Number(fw.checks_count) || 0,
            attested_count: rows.filter(r => r.status === 'pass').length,
            enabled: fw.status === 'active',
            core: false,
            locked: null,
            relevance: 'relevant',
            score: s ? s.score : null,
            score_detail: s,
            created_at: fw.created_at || null,
            updated_at: fw.updated_at || null,
        };
    });
}

// ───────────────── GET ─────────────────

router.get('/frameworks', requireAuth, requirePermission('admin_compliance'), async (req, res, next) => {
    const orgId = await requireOrgId(req, res);
    if (!orgId) return;
    res.set('Cache-Control', 'private, no-store');
    try {
        const [policy, latest, activeRegs] = await Promise.all([
            frameworkPolicy.resolve(orgId, { req }),
            complianceStore.getLatestPerCheck(orgId, { onlyCurrent: true }).catch((e) => fallback('routes/compliance/frameworks:anon', e, [])),
            frameworkPolicy.activeRegulations(orgId, { req }),
        ]);
        const byId = new Map(policy.map(p => [p.id, p]));
        const scores = scoresByFramework(_activeRowsFilter(latest, activeRegs), activeRegs);
        const calendarCounts = calendar.countByFramework();
        const nowMs = Date.now();
        const list = await Promise.all(frameworks.listBuiltin().map(async (fw) => {
            let affects = null;
            try { affects = await _affects(fw.id, orgId, _activeRowsFilter(latest, activeRegs), byId.get(fw.id)); } catch { affects = null; }
            const machineryRelevance = fw.id === 'machinery' && affects?.derived_relevance
                ? (affects.derived_relevance === 'relevant' ? 'relevant' : 'unknown')
                : null;
            return serialize(fw, byId.get(fw.id), scores, calendarCounts, nowMs, affects, machineryRelevance, activeRegs);
        }));
        res.json({ frameworks: list, custom: await _customList(orgId, _activeRowsFilter(latest, activeRegs), req), catalogue: frameworks.catalogueReview(nowMs) });
    } catch (e) {
        if (e && e.status && e.body) return res.status(e.status).json(e.body);
        log.error('[Compliance] frameworks error:', e);
        next(e);
    }
});

// ───────────────── Mutations ─────────────────

/**
 * @param {string} id
 * @param {string} action
 * @param {string | null} actorId
 */
function _evidence(orgId, id, action, actorId, extra = {}) {
    // Explicit allow-list: ids, the action, the actor id, the timestamp.
    const payload = {
        action,
        framework_id: id,
        regulation: frameworks.regulationOf(id),
        by: actorId,
        at: new Date().toISOString(),
        ...(extra.relevance ? { relevance: extra.relevance } : {}),
        ...(typeof extra.note === 'string' && extra.note ? { note: extra.note.slice(0, 500) } : {}),
        ...(typeof extra.ran === 'number' ? { checks_ran: extra.ran } : {}),
    };
    return complianceStore.addEvidence({
        organization_id: orgId,
        check_id: null,
        subject_type: 'framework',
        subject_id: id,
        payload,
    }).catch(e => log.warn('[Compliance] framework evidence failed:', e.message));
}

function _sendPolicyError(res, e) {
    if (e && e.status && e.body) return res.status(e.status).json(e.body);
    return null;
}

async function runFirstSweep(orgId, id, req) {
    try {
        const results = await runner.runFramework(orgId, id, { runType: 'manual', req });
        return { ran: Array.isArray(results) ? results.length : null, run_error: null };
    } catch (e) {
        const run_error = /** @type {Error} */ (e)?.message || String(e);
        log.warn(`[Compliance] first sweep of ${id} failed:`, run_error);
        return { ran: null, run_error };
    }
}

router.post('/frameworks/:id/enable', requireAuth, requirePermission('admin_compliance'), validate({ body: NoBody }), async (req, res, next) => {
    const orgId = await requireOrgId(req, res);
    if (!orgId) return;
    const id = req.params.id;
    const actorId = req.session?.user?.id || null;
    const scope = await controlScope(req);
    if (!scope?.canManage || scope.orgId !== orgId) return res.status(403).json({ error: 'forbidden' });
    try {
        if (!frameworks.byId(id)) return res.status(400).json({ error: 'unknown_framework', framework: id });
        await frameworkPolicy.setEnabled(orgId, id, true, actorId, { req });
        const { ran, run_error } = await runFirstSweep(orgId, id, req);
        await _evidence(orgId, id, 'framework_enabled', actorId, { ran: ran ?? undefined });
        _invalidateCounts(orgId);
        calendar.invalidate(orgId);
        const framework = await _buildOne(orgId, id, req);
        res.json({ framework, ran, ...(run_error ? { run_error } : {}) });
    } catch (e) {
        if (_sendPolicyError(res, e)) return;
        log.error('[Compliance] enable framework error:', e);
        next(e);
    }
});

router.post('/frameworks/:id/disable', requireAuth, requirePermission('admin_compliance'), validate({ body: NoBody }), async (req, res, next) => {
    const orgId = await requireOrgId(req, res);
    if (!orgId) return;
    const id = req.params.id;
    const actorId = req.session?.user?.id || null;
    const scope = await controlScope(req);
    if (!scope?.canManage || scope.orgId !== orgId) return res.status(403).json({ error: 'forbidden' });
    try {
        if (!frameworks.byId(id)) return res.status(400).json({ error: 'unknown_framework', framework: id });
        await frameworkPolicy.setEnabled(orgId, id, false, actorId, { req });
        await _evidence(orgId, id, 'framework_disabled', actorId);
        _invalidateCounts(orgId);
        calendar.invalidate(orgId);
        res.json({ framework: await _buildOne(orgId, id, req) });
    } catch (e) {
        if (_sendPolicyError(res, e)) return;
        log.error('[Compliance] disable framework error:', e);
        next(e);
    }
});

const RELEVANCE_VALUES = ['relevant', 'not_relevant', 'unknown'];

router.post('/frameworks/:id/relevance', requireAuth, requirePermission('admin_compliance'), validate({ body: NoteBody }), async (req, res, next) => {
    const orgId = await requireOrgId(req, res);
    if (!orgId) return;
    const id = req.params.id;
    const actorId = req.session?.user?.id || null;
    const relevance = req.body.relevance;
    const note = req.body.note ? req.body.note.slice(0, 500) : null;
    try {
        if (!frameworks.byId(id)) return res.status(400).json({ error: 'unknown_framework', framework: id });
        if (!RELEVANCE_VALUES.includes(relevance)) {
            return res.status(400).json({ error: 'invalid_relevance', allowed: RELEVANCE_VALUES });
        }
        await frameworkPolicy.setRelevance(orgId, id, relevance, actorId, note, { req });
        await _evidence(orgId, id, 'framework_relevance_changed', actorId, { relevance, note });
        // Every relevance-aware check reads the decision itself: re-run the
        // framework now, so a 'not_relevant' does not leave its fail rows on
        // the card until the next sweep. An inactive framework runs nothing.
        // A run failure is logged, not fatal: the decision IS stored.
        try {
            await runner.runFramework(orgId, id, { runType: 'event' });
        } catch (e) {
            log.warn('[Compliance] re-run after relevance change failed:', /** @type {Error} */ (e)?.message || String(e));
        }
        _invalidateCounts(orgId);
        calendar.invalidate(orgId);
        res.json({ framework: await _buildOne(orgId, id, req) });
    } catch (e) {
        if (_sendPolicyError(res, e)) return;
        log.error('[Compliance] framework relevance error:', e);
        next(e);
    }
});

module.exports = Object.assign(router, { serialize, RECENTLY_IN_FORCE_DAYS });

/** @typedef {Record<string, any> & { status: string }} LatestRow A compliance_checks row (getLatestPerCheck) */

/** @typedef {NonNullable<ReturnType<typeof frameworks.byId>>} Framework */

/** @typedef {Awaited<ReturnType<typeof frameworkPolicy.resolve>>[number]} FrameworkState */

/** @typedef {(import('../../compliance/calendar').Affects & { derived_relevance?: undefined }) | { detections: number, derived_relevance: string | null }} FrameworkAffects */

/** @typedef {import('express').Router & Record<string, unknown>} RouterExports */
