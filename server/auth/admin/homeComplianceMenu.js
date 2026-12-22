// @typecheck strict
const { orgScope } = require('../orgScope');
const { mayUseDefaultCompliance } = require('../defaultCompliance');
const { hasPermissionInOrg } = require('../permissions');
const { fallback } = require('../../utils/bestEffort');

const HUB = 'compliance_hub_gdpr';

/**
 * The general snapshot combines grants from all memberships. Every Compliance
 * screen is bound to the home organisation. Limit just those menu entries
 * without mutating the session's shared snapshot or consulting the pause flag.
 *
 * @param {import('express').Request} req
 * @param {{ core: string[], beta: string[], integration: string[] }} effective
 */
async function homeComplianceMenu(req, effective) {
    if (![...effective.beta, ...effective.core].some(id => id.startsWith('compliance_hub_'))) return effective;
    const entitlements = require('../../core/entitlements/entitlements');
    /** @type {Set<string>} */
    const allowed = new Set();
    try {
        const scope = await orgScope(req, { strict: true });
        const { homeOrgId } = scope;
        if (!homeOrgId && await mayUseDefaultCompliance(scope)) return effective;
        const allowedInHome = homeOrgId && await hasPermissionInOrg(req.session?.user?.id, 'admin_compliance', homeOrgId, req.session);
        const own = allowedInHome ? await entitlements.resolveEntitlements({ orgId: homeOrgId, orgLicenceOnly: true }) : null;
        if (own && !own.degraded && entitlements.snapshotHas(own, HUB)) {
            allowed.add(HUB);
            for (const id of effective.core) {
                if (id.startsWith('compliance_hub_') && entitlements.snapshotHas(own, id)) allowed.add(id);
            }
        }
    } catch (error) {
        fallback('featureAccessRoutes:homeComplianceMenu', error);
    }
    const available = (/** @type {string} */ id) => !id.startsWith('compliance_hub_') || allowed.has(id);
    return { ...effective, beta: effective.beta.filter(available), core: effective.core.filter(available) };
}

module.exports = { homeComplianceMenu };
