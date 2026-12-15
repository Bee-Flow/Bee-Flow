// @typecheck
/**
 * Which organisation's ceiling applies to a Nextcloud scope check.
 * Split out of ncScopeGuard.js (file budget); behaviour unchanged.
 */

'use strict';

// Background credentials can lack a user object. Read the live membership
// in that case, including group-only accounts, without caching a previous
// organisation across jobs. Never turn a store outage into a missing ceiling.
async function _orgForUser(userId) {
    if (!userId) return null;
    const { orgScope } = require('../../auth/orgScope');
    const membership = await orgScope({ session: { user: { id: userId } } }, { strict: true });
    return membership.orgId;
}

/**
 * The org whose ceiling applies to a call: the one the caller named, else the
 * session's (connector or login), else the user's stored row. checkToolCall and
 * filterResult call it, so a caller that passes no orgId (the /mcp integrations
 * surface does not) still gets the org layer. THROWS when the user row cannot
 * be read; the guard turns that into a denial.
 */
async function resolveScopeOrg({ orgId = null, session = null, userId = null } = {}) {
    return orgId || session?.connectorOrgId || session?.user?.organizationId || await _orgForUser(userId);
}

module.exports = { resolveScopeOrg };
