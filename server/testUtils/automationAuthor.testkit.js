// @typecheck strict
'use strict';

// Routes under test still have to enforce the share on the resource.
async function resolveFreshAccountPermissions() {
    return { orgId: 'org1', holds: (/** @type {string} */ right) => right === 'use_automations' };
}

module.exports = { resolveFreshAccountPermissions };
