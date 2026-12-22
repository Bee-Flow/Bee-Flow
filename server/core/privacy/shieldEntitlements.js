// @typecheck strict
const { unavailable } = require('../http/errors');

const CAPABILITIES = /** @type {const} */ ([
    'pii_tokenize', 'web_search_guard', 'custom_data_types', 'advanced_usage_monitoring',
]);

/**
 * @param {string} organizationId
 * @param {typeof import('../../license')} [lic]
 */
async function shieldEntitlements(organizationId, lic = require('../../license')) {
    try {
        const scope = { organizationId };
        const verified = typeof lic.resolveVerifiedOrgFeatures === 'function'
            ? await lic.resolveVerifiedOrgFeatures(organizationId) : null;
        const tier = verified?.tier ?? await lic.resolveTier(scope);
        const entries = await Promise.all(CAPABILITIES.map(async (feature) => [
            feature,
            verified ? verified.features.has(feature) : (
                typeof lic.hasFeature === 'function'
                    ? await lic.hasFeature(scope, feature) : lic.tiers.tierHasFeature(tier, feature)
            ),
        ]));
        return { tier, capabilities: /** @type {Record<typeof CAPABILITIES[number], boolean>} */ (Object.fromEntries(entries)) };
    } catch (error) {
        require('../../telemetry/log').warn('[OrgPrivacyShield] Licence verification failed', error);
        throw unavailable('shield_access_unavailable', 'Unable to verify Privacy Shield access. Try again.');
    }
}

/**
 * @param {import('express').Request} req
 * @param {string} [target]
 * @param {Pick<typeof import('../../stores/userStore'), 'getUser'>} [users]
 * @param {typeof import('../../auth/permissions').isOrgAdminForOrg} [isOrgAdmin]
 */
async function verifiedHomeShieldAdmin(req, target, users = require('../../stores/userStore'), isOrgAdmin = require('../../auth/permissions').isOrgAdminForOrg) {
    const id = req.session?.user?.id;
    if (!id) return null;
    const user = await users.getUser(id, { accessOnly: true });
    const home = user?.organizationId;
    if (!home || (target && home !== target)) return null;
    return await isOrgAdmin(req, home) ? home : null;
}

module.exports = { shieldEntitlements, verifiedHomeShieldAdmin };
