// @typecheck strict
const { hasPermissionInOrg, isOrgAdminForOrg } = require('../../auth/permissions');
const { mayUseDefaultCompliance } = require('../../auth/defaultCompliance');
const users = require('../../stores/userStore');

/** @param {import('express').Request} req */
async function controlScope(req) {
    const actorId = req.session?.user?.id;
    if (!actorId) return null;
    const user = await users.getUser(actorId, { accessOnly: true });
    const orgId = user?.organizationId;
    if (!orgId) return null;
    return { orgId, actorId, canManage: await isOrgAdminForOrg(req, orgId) };
}

/**
 * The general capability gate can reuse session grants from other memberships.
 * Compliance data and settings always belong to the verified home organisation.
 * Preserve the standalone self-hosted bucket, guarded at the API mount.
 * @param {boolean} needsAdminPermission
 */
function homeComplianceGuard(needsAdminPermission) {
    /** @type {import('express').RequestHandler} */
    return async (req, res, next) => {
        if (!req.session?.isAuthenticated) return next();
        const policy = require('../../compliance/frameworkPolicy');
        try {
            const scope = await require('../../auth/orgScope').orgScope(req, { strict: true });
            const { homeOrgId } = scope;
            if (homeOrgId) {
                if (needsAdminPermission && !await hasPermissionInOrg(req.session.user?.id, 'admin_compliance', homeOrgId, req.session)) {
                    res.status(403).json({ error: 'forbidden' });
                    return;
                }
                await policy.requireHubAccess(homeOrgId, req);
            } else if (!await mayUseDefaultCompliance(scope)) {
                res.status(403).json({ error: 'org_required' });
                return;
            }
            next();
        } catch (error) {
            if (error instanceof policy.FrameworkLockedError || error instanceof policy.EntitlementsUnavailableError) {
                res.status(error.status).json(error.body);
                return;
            }
            next(error);
        }
    };
}

module.exports = {
    controlScope,
    requireHomeCompliance: homeComplianceGuard(true),
    requirePublishedPolicyAccess: homeComplianceGuard(false),
};
