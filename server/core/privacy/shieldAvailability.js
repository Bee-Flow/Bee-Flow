// @typecheck strict
const { fallback } = require('../../utils/bestEffort');

/**
 * Product visibility only. The runtime still resolves the full policy before
 * enforcing it. Do not fetch a detector status, plan or custom terms here.
 * @param {string|null|undefined} orgId
 * @param {'organisation'|'automations'} [surface]
 */
async function hasOrgShield(orgId, surface = 'organisation') {
    if (!orgId) return false;
    try {
        const policy = await require('../../stores/configStore').getConfig(`org_privacy_shield_${orgId}`);
        return policy?.enabled === true && (surface !== 'automations' || policy.applyToAutomations !== false);
    } catch (error) {
        return fallback('shieldAvailability:organisation', error, false);
    }
}

module.exports = { hasOrgShield };
