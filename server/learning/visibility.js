// @typecheck strict
// Server-side resolution of WHICH lessons a user can actually access, so badge
// and certificate eligibility is computed against the same lesson set the client
// shows (the client filters gated lessons out of courses; the server must not
// demand lessons the user can't even see).
//
// This is the only impure piece of the completion pipeline: it asks the
// permission system and the entitlements resolver for the session user, then
// hands a pure { [courseId]: lessonIds[] } map to completion.js.
//
// Fail-closed: when either lookup is degraded (Redis/DB trouble), we return
// `visibleByCourse: undefined`, which makes completion.js fall back to
// requiring ALL lessons — an outage can make badges temporarily stricter, but
// can never mint certificates.

const { getUserPermissions, isPermissionLookupDegraded } = require('../auth/permissions');
const { resolveCapabilitySet } = require('../core/entitlements/entitlements');
const { buildVisibleByCourse, productCatalog } = require('./courseCatalog');

/** Personal accounts can use their own protection.
 * @param {string | null | undefined} orgId */
async function hasShieldLessons(orgId) {
    if (!orgId) return true;
    const policy = await require('../stores/configStore').getConfig(`org_privacy_shield_${orgId}`);
    return policy?.enabled === true;
}

/** @param {string | null | undefined} orgId
 * @param {import('express').Request} [req] */
async function visibleCatalog(orgId, req) {
    const { hasCapability } = require('../core/entitlements/entitlements');
    const [shield, compliance] = await Promise.all([
        hasShieldLessons(orgId),
        hasCapability('compliance_hub_gdpr', { orgId, userId: req?.session?.user?.id, session: req?.session, req }),
    ]);
    return productCatalog(shield, compliance);
}

/**
 * @param {{ userId: string, orgId?: string | null,
 *   session?: (NonNullable<import("../core/entitlements/entitlements").ResolveInput['session']> & { isAdmin?: boolean }) | null,
 *   req?: import("../core/entitlements/entitlements").ResolveInput['req'] }} opts
 */
async function resolveVisibleByCourse({ userId, orgId = null, session = null, req = null }) {
    let perms = null;
    let capSet = null;
    let shield = false;
    try {
        [perms, capSet, shield] = await Promise.all([
            getUserPermissions(userId, session),
            resolveCapabilitySet({ userId, orgId, session, req }),
            hasShieldLessons(orgId),
        ]);
    } catch (_) {
        return { visibleByCourse: undefined, degraded: true };
    }
    if (!Array.isArray(perms) || !capSet || capSet.degraded || isPermissionLookupDegraded()) {
        return { visibleByCourse: undefined, degraded: true };
    }
    /** @param {string} featureId */
    const hasFeature = (featureId) => capSet.has(featureId);
    return { visibleByCourse: buildVisibleByCourse(perms, hasFeature, shield), degraded: false };
}

module.exports = { resolveVisibleByCourse, hasShieldLessons, visibleCatalog };
