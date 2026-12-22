// @typecheck
/**
 * An active framework needs the hub, the framework capability and the
 * organisation's opt-in (implicit for GDPR, AI Act and ISO 27001). The
 * request path honours the caller's grants. Only concurrent reads share
 * the organisation's snapshot. Relevance is separate.
 */

const { createFrameworkControls } = require('./frameworkControls');
const complianceStore = require('../stores/complianceStore');
const frameworks = require('./frameworks');
const log = require('../telemetry/log');
const { bestEffort } = require('../utils/bestEffort');

const CUSTOM_CAPABILITY = 'compliance_hub_custom';
const HUB_CAPABILITY = 'compliance_hub_gdpr';
const CUSTOM = { id: 'custom', regulation: frameworks.CUSTOM_REGULATION, capability: CUSTOM_CAPABILITY, core: true, relevance_gate: false };
const CONTROL_FRAMEWORKS = [...frameworks.listBuiltin(), CUSTOM];

// Event names emitted through compliance/events.js (that module owns the bus;
// it does not need to know these names to relay them — handlers subscribe by
// string). Payload: { orgId, frameworkId, regulation, actorId, at } and, for
// the relevance event, { relevance, note }.
const POLICY_EVENTS = Object.freeze({
    FRAMEWORK_ENABLED: 'framework_enabled',
    FRAMEWORK_DISABLED: 'framework_disabled',
    FRAMEWORK_RELEVANCE_CHANGED: 'framework_relevance_changed',
});

// ── errors (routes map status/body straight through) ─────────────────────

const { RELEVANCE_VALUES, UnknownFrameworkError, FrameworkCoreError, FrameworkLockedError, EntitlementsUnavailableError, InvalidRelevanceError } = require('./frameworkPolicyErrors');

// ── lazy deps (the resolver pulls in the licence + telemetry layers) ──────

let _entitlements = null;
function _ent() {
    if (!_entitlements) _entitlements = require('../core/entitlements/entitlements');
    return _entitlements;
}
function _upgradeUrl() {
    return process.env.LICENSE_UPGRADE_URL || 'https://beeflow.nl/pricing';
}
function _requiredTier(capId) {
    try {
        const cap = _ent().registry.getCapability(capId);
        const feature = cap?.licenseFeature || capId;
        const { findRequiredTierForFeature } = require('../license/middleware');
        return findRequiredTierForFeature(feature) || 'enterprise';
    } catch {
        return 'enterprise';
    }
}

// ── settings parsing ─────────────────────────────────────────────────────

/**
 * @param {string} v
 */
function _asArray(v) {
    if (Array.isArray(v)) return v;
    if (typeof v === 'string') { try { const p = JSON.parse(v); return Array.isArray(p) ? p : []; } catch { return []; } }
    return [];
}
/**
 * @param {string} v
 */
function _asObject(v) {
    if (v && typeof v === 'object' && !Array.isArray(v)) return v;
    if (typeof v === 'string') { try { const p = JSON.parse(v); return p && typeof p === 'object' && !Array.isArray(p) ? p : {}; } catch { return {}; } }
    return {};
}

/**
 * @param {string} orgId
 */
async function _settings(orgId) {
    const s = await complianceStore.getSettings(orgId);
    return {
        enabled: new Set(_asArray(s?.enabled_frameworks).filter(x => typeof x === 'string')),
        relevance: _asObject(s?.framework_relevance),
    };
}

// ── licence ──────────────────────────────────────────────────────────────

async function _snapshot({ orgId, req, fresh = false }) {
    let snap = null;
    try {
        snap = await _ent().resolveEntitlements({
            orgId,
            // A shared workspace can inherit a member's personal tier. The
            // organisation's compliance ceiling must use its own licence.
            orgLicenceOnly: !req && Boolean(orgId),
            userId: req?.session?.user?.id || null,
            session: fresh ? null : req?.session || null,
            req: fresh ? null : req || null,
        });
    } catch {
        snap = null;
    }
    if (!snap || snap.degraded) throw new EntitlementsUnavailableError(orgId);
    return snap;
}

function _inCeiling(snap, cap) {
    const set = snap._sets?.ceiling?.[cap.kind];
    if (set && typeof set.has === 'function') return set.has(cap.id);
    const arr = snap.ceiling?.[cap.kind];
    return Array.isArray(arr) && arr.includes(cap.id);
}

/**
 * null when the capability is effective; 'not_granted' when it is in the
 * plan/licence ceiling but not switched on for the org; 'ceiling' when the
 * plan does not include it — or when no tier declares the id at all, which
 * is the same thing from the org's point of view.
 */
function _lockReason(snap, capId) {
    const ent = _ent();
    const cap = ent.registry.getCapability(capId);
    if (!cap) return 'ceiling';
    if (ent.snapshotHas(snap, capId)) return null;
    if (cap.aliasOf && ent.snapshotHas(snap, cap.aliasOf)) return null;
    return _inCeiling(snap, cap) ? 'not_granted' : 'ceiling';
}

function _lock(snap, capId, reason) {
    if (!reason) return null;
    return {
        feature: capId,
        required: _requiredTier(capId),
        current: snap?.tier || null,
        upgrade_url: _upgradeUrl(),
    };
}

// Coalesce simultaneous events. A completed read must never authorise the
// next job after a plan change, even when it runs in another server process.
const _pending = new Map();

/** @param {string} orgId */
async function _orgState(orgId) {
    const hit = _pending.get(orgId);
    if (hit) return hit;
    const pending = _readOrgState(orgId);
    _pending.set(orgId, pending);
    try {
        return await pending;
    } finally {
        if (_pending.get(orgId) === pending) _pending.delete(orgId);
    }
}

async function _readOrgState(orgId) {
    // The default bucket describes people *without* an organisation.
    const snap = await _snapshot({ orgId: orgId === 'default' ? null : orgId, req: null });
    const enabled = _lockReason(snap, HUB_CAPABILITY) === null;
    const settings = enabled ? await _settings(orgId) : { enabled: new Set(), relevance: {} };
    return { settings, snap, enabled };
}

/** Organisation-level gate for work outside the authenticated API mount. */
async function isHubActive(orgId) {
    if (!orgId) return false;
    const [state, controls] = await Promise.all([_orgState(orgId), complianceStore.getControls(orgId)]);
    return state.enabled && controls.enabled;
}

function invalidate(orgId) {
    if (orgId === undefined) _pending.clear();
    else _pending.delete(orgId);
}

// ── public ───────────────────────────────────────────────────────────────

function _entry(fw, settings, snap, controls, orgSnap = snap) {
    const cap = fw.capability;
    const missingHub = _lockReason(orgSnap, HUB_CAPABILITY) || _lockReason(snap, HUB_CAPABILITY);
    const reason = missingHub || _lockReason(orgSnap, cap) || _lockReason(snap, cap);
    const enabled = controls.choices[fw.id] ?? (fw.core || settings.enabled.has(fw.id));
    const relevance = fw.relevance_gate
        ? (RELEVANCE_VALUES.includes(settings.relevance[fw.id]) ? settings.relevance[fw.id] : 'unknown')
        : (settings.relevance[fw.id] === 'not_relevant' ? 'not_relevant' : 'relevant');
    return {
        id: fw.id,
        regulation: fw.regulation,
        enabled,
        active: controls.enabled && enabled && !reason,
        core: fw.core,
        locked: /** @type {'ceiling' | 'not_granted' | null} */ (reason),
        lock: _lock(snap, missingHub ? HUB_CAPABILITY : fw.capability, reason),
        relevance,
    };
}

/**
 * Per-framework state for one org. With `req` the licence is the caller's own
 * (super-admins see their full ceiling); without it, the org-level answer.
 * Throws EntitlementsUnavailableError when the licence cannot be resolved —
 * a runner must then skip the org, not run with an empty set.
 * @param {string} orgId
 * @param {{ req?: import('express').Request | null }} [opts]
 */
async function resolve(orgId, { req = null } = {}) {
    return (await resolveScope(orgId, { req })).frameworks;
}

/**
 * The caller may configure custom framework records when their license permits it.
 * @param {string} orgId
 */
async function customUnlocked(orgId, { req = null } = {}) {
    return (await licensedRegulations(orgId, { req })).has(frameworks.CUSTOM_REGULATION);
}

/**
 * Read access to historical results is based on the licence independently of
 * the org's operational switches.
 * @param {string} orgId
 * @param {{req?: import('express').Request | null}} [opts]
 */
async function licensedRegulations(orgId, { req = null } = {}) {
    const org = orgId || 'default';
    const { snap: orgSnap } = await _orgState(org);
    const viewer = req ? await _snapshot({ orgId: org, req }) : orgSnap;
    return _licensed(orgSnap, viewer);
}

function _licensed(orgSnap, viewer) {
    const licensed = new Set();
    const allowed = capId => !_lockReason(orgSnap, capId) && !_lockReason(viewer, capId);
    if (!allowed(HUB_CAPABILITY)) return licensed;
    for (const fw of frameworks.listBuiltin()) {
        if (allowed(fw.capability)) licensed.add(fw.regulation);
    }
    if (allowed(CUSTOM_CAPABILITY)) licensed.add(frameworks.CUSTOM_REGULATION);
    return licensed;
}

/**
 * @param {string} orgId
 * @param {{req?: import('express').Request | null}} [opts]
 * @returns {Promise<import('./selection').Selection>}
 */
async function activeRegulations(orgId, { req = null } = {}) {
    return (await resolveScope(orgId, { req })).active;
}

/**
 * Read one consistent operational scope and the caller's independent
 * licensed register access for aggregate views.
 * @param {string} orgId
 * @param {{req?: import('express').Request | null}} [opts]
 */
async function resolveScope(orgId, { req = null } = {}) {
    const org = orgId || 'default';
    const [state, controls] = await Promise.all([_orgState(org), complianceStore.getControls(org)]);
    const viewer = req ? await _snapshot({ orgId: org, req }) : state.snap;
    const licensed = _licensed(state.snap, viewer);
    const entries = frameworks.listBuiltin().map(fw => _entry(fw, state.settings, viewer, controls, state.snap));
    /** @type {import('./selection').Selection} */
    const active = new Set();
    if (controls.enabled) {
        for (const fw of entries) {
            if (fw.active && licensed.has(fw.regulation)) active.add(fw.regulation);
        }
        if (controls.choices.custom !== false && licensed.has(frameworks.CUSTOM_REGULATION)) active.add(frameworks.CUSTOM_REGULATION);
    }
    Object.defineProperties(active, {
        scopeRevision: { value: controls.scope_revision },
        scopeChangedAt: { value: controls.scope_changed_at },
    });
    return { frameworks: entries, active, licensed };
}

async function requireHubAccess(orgId, req) {
    const [orgSnap, viewer] = await Promise.all([
        _snapshot({ orgId: orgId === 'default' ? null : orgId, req: null }),
        _snapshot({ orgId, req, fresh: true }),
    ]);
    const hubLock = _lockReason(orgSnap, HUB_CAPABILITY) || _lockReason(viewer, HUB_CAPABILITY);
    if (hubLock) throw new FrameworkLockedError('compliance', hubLock, _lock(orgSnap, HUB_CAPABILITY, hubLock));
    return { orgSnap, viewer };
}

async function controlsContext(orgId, req) {
    const access = await requireHubAccess(orgId, req);
    return { settings: await _settings(orgId), ...access };
}

const { getControls, updateControls } = createFrameworkControls({
    complianceStore,
    loadContext: controlsContext,
    projectEntries: (controls, { settings, orgSnap, viewer }) =>
        CONTROL_FRAMEWORKS.map(fw => _entry(fw, settings, viewer, controls, orgSnap)),
    afterUpdate: (orgId, actorId, applied) => {
        invalidate(orgId);
        _bestEffortCountsInvalidate(orgId);
        require('../core/entitlements/chatMonitoringFlag').invalidate(orgId);
        for (const [id, on] of Object.entries(applied || {})) {
            _emit(on ? POLICY_EVENTS.FRAMEWORK_ENABLED : POLICY_EVENTS.FRAMEWORK_DISABLED, {
                orgId, frameworkId: id, regulation: frameworks.regulationOf(id), actorId, at: new Date().toISOString(),
            });
        }
    },
});

function _emit(name, payload) {
    try {
        const events = require('./events');
        if (typeof events.emit === 'function') events.emit(name, payload);
    } catch (e) {
        log.warn(`[FrameworkPolicy] emit ${name} failed:`, /** @type {Error} */ (e).message);
    }
}

/**
 * @param {string | number | null} orgId
 */
function _bestEffortCountsInvalidate(orgId) {
    // The counts body caches the framework set for 60 s per org; bust it so the
    // rail and the header pick up an enable/disable on the very next poll.
    try { require('./countsCache').invalidate(orgId); } catch (err) { bestEffort('compliance/frameworkPolicy:_bestEffortCountsInvalidate', err); /* not shipped yet */ }
}

/**
 * Switch an opt-in framework on or off. Throws UnknownFrameworkError,
 * FrameworkCoreError (disable of a core framework) or FrameworkLockedError
 * (enable of a framework the licence does not cover). Enabling a core
 * framework is a no-op. Returns the framework's resolved entry.
 */
async function setEnabled(orgId, id, on, actorId = null, { req = null } = {}) {
    const org = orgId || 'default';
    const fw = frameworks.byId(id);
    if (!fw) throw new UnknownFrameworkError(id);
    if (fw.core) {
        if (!on) throw new FrameworkCoreError(id);
        return (await resolve(org, { req })).find(e => e.id === id);
    }
    const response = await updateControls(org, req, { frameworks: { [id]: on } }, actorId, { legacy: true });
    return response.frameworks.find(e => e.id === id);
}

/**
 * Record whether a relevance-gated framework applies to this org. Stored as
 * `framework_relevance[id] = relevance` (the checks read exactly that) with
 * who/when/why under `framework_relevance.meta[id]`.
 */
async function setRelevance(orgId, id, relevance, actorId = null, note = null, { req = null } = {}) {
    const org = orgId || 'default';
    const fw = frameworks.byId(id);
    if (!fw) throw new UnknownFrameworkError(id);
    if (!RELEVANCE_VALUES.includes(relevance)) throw new InvalidRelevanceError(relevance);
    const entry = (await resolve(org, { req })).find(item => item.id === id);
    if (entry?.locked && entry.lock) throw new FrameworkLockedError(id, entry.locked, entry.lock);

    const { relevance: existing } = await _settings(org);
    const at = new Date().toISOString();
    const meta = { ..._asObject(existing.meta), [id]: { set_by: actorId, set_at: at, note: note ? String(note).slice(0, 500) : null } };
    const nextRelevance = { ...existing, [id]: relevance, meta, set_by: actorId, set_at: at };
    await complianceStore.saveSettings(org, { framework_relevance: nextRelevance });
    invalidate(org);
    _bestEffortCountsInvalidate(org);
    if (existing[id] !== relevance) {
        _emit(POLICY_EVENTS.FRAMEWORK_RELEVANCE_CHANGED, {
            orgId: org, frameworkId: id, regulation: fw.regulation, relevance, note: note || null, actorId, at,
        });
    }
    return (await resolve(org, { req })).find(e => e.id === id);
}

module.exports = {
    resolve,
    resolveScope,
    getControls,
    updateControls,
    licensedRegulations,
    isHubActive,
    activeRegulations,
    customUnlocked,
    setEnabled,
    setRelevance,
    invalidate,
    POLICY_EVENTS,
    RELEVANCE_VALUES,
    requireHubAccess,
    UnknownFrameworkError,
    FrameworkCoreError,
    FrameworkLockedError,
    EntitlementsUnavailableError,
    InvalidRelevanceError,
};
