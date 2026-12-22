// @typecheck strict
const userStore = require('../../stores/userStore');
const { fallback } = require('../../utils/bestEffort');

// Navigation needs only the home organisation's master switch. Do not fetch
// the full admin response, custom tests, or probe a detector on app start.
/** @param {import('express').Request} req */
async function privacyShieldOrgId(req) {
    try {
        const userId = req.session.user?.id;
        const id = userId ? (await userStore.getUser(userId, { accessOnly: true }))?.organizationId : null;
        const { hasOrgShield } = require('./shieldAvailability');
        return id && await hasOrgShield(id) ? id : null;
    } catch (e) {
        return fallback('featureAccessRoutes:privacyShieldOrgId', e, null);
    }
}

/** @param {import('express').Request} req */
async function privacyShieldManageOrgId(req) {
    try {
        const { shieldEntitlements, verifiedHomeShieldAdmin } = require('./shieldEntitlements');
        const id = await verifiedHomeShieldAdmin(req);
        if (!id) return null;
        await Promise.all([
            shieldEntitlements(id),
            require('./shieldAvailability').readMainPolicy(id),
        ]);
        return id;
    } catch (err) {
        return fallback('featureAccessRoutes:privacyShieldManageOrgId', err, null);
    }
}

module.exports = { privacyShieldOrgId, privacyShieldManageOrgId };
