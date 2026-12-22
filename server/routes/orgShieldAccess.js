// @typecheck strict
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
 * @param {Pick<typeof import('../stores/configStore'), 'getConfig'>} store
 */
async function readEditorPolicy(req, orgId, store) {
    const policy = await store.getConfig(`org_privacy_shield_${orgId}`);
    if (!editorAvailable(req, policy)) throw new HttpError(404, 'not_found', 'Not found.');
    return policy;
}

module.exports = { editorAvailable, readEditorPolicy };
