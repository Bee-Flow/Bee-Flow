// @typecheck strict
/**
 * Authorization for the monitoring read endpoints (/api/usage/guardrails/*,
 * /api/usage/integrations/*).
 *
 * These endpoints expose the org's egress ledger and guardrail events —
 * per-user violation counts, detected PII categories, destinations. Until this
 * middleware existed they were readable by ANY authenticated org member: the
 * mount-level gate in index.js checks the licence capability
 * (advanced_usage_monitoring), not a role, and attachOrgFilter checks only
 * `isAuthenticated`. routes/terminations.js had the correct rule all along
 * (requireOwnOrgAdminScope); this is that rule, applied here.
 *
 * Scope matrix (the organisation: routes/monitoringOrg.mts over
 * auth/adminOrg.mts resolveAdminOrgId):
 *   organisation admin          → 200, scoped to their HOME organisation, only
 *                                  when the strict org-admin check holds there;
 *                                  admin rights in another organisation through
 *                                  a group open nothing of it
 *   org member without admin    → 403
 *   platform admin              → 200, scoped to ?orgId, else the organisation
 *                                  on their own user record
 *   platform admin, neither     → 403 (per-org dashboards, not a global console)
 *   consumer (no org)           → 200, scoped to their OWN rows only; the
 *                                  personal privacy panel keeps working and a
 *                                  ?user= param can't widen the scope
 *
 * Also stamps `excludeDryRun` on the filters: every consumer of this
 * middleware is a dashboard, and dry-run automation traffic is rehearsal, not
 * egress — the compliance checks already excluded it, the dashboards did not.
 *
 * Runs AFTER usage.js's attachOrgFilter, which owns 401 + filter construction.
 */

const { resolveUserOrgIds } = require('../auth');
const userStore = require('../stores/userStore');
const { createMonitoringOrg } = require('./monitoringOrg.mts');

const monitoringOrg = createMonitoringOrg({
    // Read at call time: auth/permissions is the barrel that builds the gate with the real stores.
    resolveAdminOrgId: (/** @type {import('express').Request} */ req) => require('../auth/permissions').resolveAdminOrgId(req),
    getUser: (/** @type {string} */ userId) => userStore.getUser(userId),
});

/**
 * @param {NextFunction} next
 */
async function requireMonitoringScope(/** @type {import('express').Request} */ req, /** @type {import('express').Response} */ res, next) {
    if (!req.session?.isAuthenticated || !req.session?.user) {
        return res.status(401).json({ error: 'Not authenticated' });
    }
    const orgIds = await resolveUserOrgIds(req);

    // Consumer account — no org. attachOrgFilter already forced
    // usageFilters.userId to the session user; re-force it here so this
    // middleware is safe even if route wiring changes.
    if (orgIds !== null && orgIds.size === 0) {
        if (req.usageFilters) {
            req.usageFilters.userId = req.session.user.id;
            delete req.usageFilters.organizationId;
            req.usageFilters.excludeDryRun = true;
        }
        return next();
    }

    /** @type {string} */
    let orgId;
    try {
        orgId = await monitoringOrg.monitoringOrgId(req);
        // The mount checks the viewer's grants across all memberships.
        // Activity also requires a current grant on this specific organisation.
        const { features } = await require('../license').resolveVerifiedOrgFeatures(orgId);
        if (!features.has('advanced_usage_monitoring')) {
            return res.status(403).json({ error: 'feature_locked', feature: 'advanced_usage_monitoring' });
        }
    } catch (err) {
        return next(err);
    }
    if (req.usageFilters) {
        // The org comes from the session or the platform admin's choice, never from a member's query.
        req.usageFilters.organizationId = orgId;
        req.usageFilters.excludeDryRun = true;
    }
    return next();
}

module.exports = { requireMonitoringScope };

/** @typedef {import('express-serve-static-core').NextFunction} NextFunction */
