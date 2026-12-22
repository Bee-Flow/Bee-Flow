// @typecheck strict
const { readMainPolicy } = require('../core/privacy/shieldAvailability');
const { verifiedHomeShieldAdmin } = require('../core/privacy/shieldEntitlements');
const { HttpError } = require('../core/http/errors');

/**
 * Call only after checking administrator rights for the target organisation.
 * The stored switch decides access, never the incoming form. Operators can
 * provision an organisation or reopen its saved policy after deactivation.
 * @param {import('express').Request} req
 * @param {{enabled?: boolean} | null | undefined} policy
 */
function editorAvailable(req, policy) {
    return policy?.enabled === true || require('../auth/permissions').isSuperAdmin(req);
}

/**
 * @param {import('express').Request} req
 * @param {string} orgId
 * @param {Pick<typeof import('../stores/configStore'), 'getConfig'|'getConfigFresh'>} store
 * @param {{allowHomeOff?: boolean, activeOnly?: boolean, homeAdmin?: typeof verifiedHomeShieldAdmin}} [options]
 */
async function readEditorPolicy(req, orgId, store, { allowHomeOff = false, activeOnly = false, homeAdmin = verifiedHomeShieldAdmin } = {}) {
    const policy = await readMainPolicy(orgId, store);
    if (policy?.enabled === true) return policy;
    const mayInspect = !activeOnly && (editorAvailable(req, policy) || (allowHomeOff && await homeAdmin(req, orgId)));
    if (!mayInspect) throw new HttpError(404, 'not_found', 'Not found.');
    return policy;
}

module.exports = { editorAvailable, readEditorPolicy };
