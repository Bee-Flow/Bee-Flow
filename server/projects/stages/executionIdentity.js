// @typecheck strict
'use strict';

const { fallback } = require('../../utils/bestEffort');
const { HttpError } = require('../../core/http/errors');
const { isBoundPrincipal, isStagePrincipal, rightsOf } = require('../../shared/stagePrincipal.mts');

/** @typedef {import('./model').StageRow} StageRow
 * @typedef {{runAsUserId?:string|null, organizationId?:string|null, identityPolicy?:unknown}} Subject
 * @typedef {{name?:string|null, displayName?:string|null, email?:string|null}} Profile
 * @param {{getUser: (id:string) => Promise<Profile|null|undefined>}} users
 * @param {Subject & {projectId:string}} stage
 */
async function runIdentity(users, stage) {
    const userId = stage.runAsUserId;
    if (!userId) return { userId: null, name: null };
    if (isStagePrincipal(userId)) {
        return { userId, name: null, organization: true,
            enabled: isBoundPrincipal(stage) && rightsOf(stage.identityPolicy)?.enabled === true };
    }
    try {
        const user = await users.getUser(userId);
        return { userId, name: user?.name || user?.displayName || user?.email || null };
    } catch (err) {
        return fallback('projects/stages/executionIdentity:runIdentity', err, { userId, name: null });
    }
}

/** Deployment belongs to a human, even when execution does not.
 * @param {StageRow} stage @param {string} actorId @param {string|null} ownerId
 */
function assertController(stage, actorId, ownerId) {
    if (actorId !== ownerId) throw new HttpError(403, 'solution_owner_only', 'Only the Solution owner can deploy.');
    const controller = isBoundPrincipal(stage) ? stage.identityControllerId : stage.runAsUserId;
    if (actorId !== controller) throw new HttpError(403, 'run_as_mismatch', 'The stage runs as somebody else.');
}

/** @param {string} userId */
async function groupsOf(userId) {
    const user = await require('../../stores/userStore').getUser(userId);
    return user ? require('../../auth/orgMembership').parseGroupIds(user).map(String) : [];
}

/** Binding validation and deployment readiness must agree. Organisation
 * identities have no group memberships and need both independent grants.
 * @param {Subject} stage @param {Record<string, unknown>} deps
 */
async function connectionCheck(stage, deps) {
    const userId = stage.runAsUserId;
    const service = isStagePrincipal(userId);
    const rights = rightsOf(stage.identityPolicy);
    const groups = typeof deps.groupsOf === 'function' ? deps.groupsOf : groupsOf;
    const runningUserGroups = service || !userId ? [] : await groups(userId);
    const authorize = typeof deps.authorizeConnectionUse === 'function'
        ? deps.authorizeConnectionUse : require('../../stores/integrationConnectionStore').authorizeConnectionUse;
    return async (/** @type {string} */ connectionId) => {
        if (service && (!rights?.enabled || !rights.allowHttp || !rights.connectionIds.includes(connectionId))) {
            return { ok: false, reason: 'stage_identity_scope' };
        }
        return authorize({ connectionId, runningUserId: userId, runningUserOrgId: stage.organizationId || null, runningUserGroups });
    };
}

module.exports = { assertController, runIdentity, connectionCheck };
