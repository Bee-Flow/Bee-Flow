// @typecheck strict
'use strict';

// The licence, permission to build, and role on one workflow are independent.
// In particular, a Run share does not confer use of the builder and a builder
// still needs the appropriate share to work on someone else's workflow.
const { HttpError } = require('../core/http/errors');
const { tagGate } = require('../auth/gateMeta');
const log = require('../telemetry/log');

/** @param {string | null | undefined} userId */
async function canBuildAutomations(userId) {
    if (!userId) return false;
    const { resolveFreshAccountPermissions } = require('../auth/permissions');
    const current = await resolveFreshAccountPermissions(userId);
    // Personal installations have no organisation Roles screen. An absent
    // account or a failed lookup must never take this branch.
    return !!current && (!current.orgId || current.holds('use_automations'));
}

/** @param {string | null | undefined} userId */
async function assertAutomationAuthor(userId) {
    if (!userId) throw new HttpError(401, 'unauthorized', 'Not signed in.');
    let allowed;
    try {
        allowed = await canBuildAutomations(userId);
    } catch (err) {
        log.error('[automation] could not verify author permissions', err);
        throw new HttpError(503, 'auth_unavailable', 'Could not check your permissions. Try again shortly.');
    }
    if (!allowed) {
        throw new HttpError(403, 'automation_author_required', 'You need the Use Automations permission to build workflows.');
    }
}

/** @type {import('express').RequestHandler} */
async function requireAutomationAuthor(req, _res, next) {
    await assertAutomationAuthor(req.session?.user?.id);
    return next();
}
tagGate(requireAutomationAuthor, { axis: 'rbac', anyOf: ['use_automations', 'all'] });

/** @type {import('express').RequestHandler} */
function requireBuilderForWrites(req, res, next) {
    if (req.method === 'GET' || req.method === 'HEAD' || req.method === 'OPTIONS') return next();
    return requireAutomationAuthor(req, res, next);
}

// These are actions on a run or a published workflow. Their handlers check
// the caller, the particular grant and the run state. Starts and retries that
// would run a working copy check the author right in assertStartAccess too.
// Approvals and hosted forms have their own routers, mounted before this one.
const RUN_ACTION = /^\/runs\/[^/]+\/(?:approve-step|form|cancel|approve)\/?$/i;
const WORKFLOW_ACTION = /^\/[^/]+\/(?:run|runs\/[^/]+\/retry|caller-notice\/seen|agent-invoke|form-pick)\/?$/i;

/** @type {import('express').RequestHandler} */
function requireAuthorForAutomationWrites(req, res, next) {
    if (req.method === 'POST' && (RUN_ACTION.test(req.path) || WORKFLOW_ACTION.test(req.path))) return next();
    return requireBuilderForWrites(req, res, next);
}

module.exports = { canBuildAutomations, assertAutomationAuthor, requireAutomationAuthor, requireBuilderForWrites, requireAuthorForAutomationWrites };
