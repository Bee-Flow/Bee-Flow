// @typecheck strict
/**
 * Who may build, and who may read, a Studio app (routes/studioApps/).
 *
 * Shared by every part of the /api/studio-apps router: the manage_apps gate
 * (ONE instance, so every write route goes through the same middleware), the
 * caller's audience, the uniform read refusal, and the owner's organisation.
 */

const userStore = require('../../stores/userStore');
const { resolveAudienceContext } = require('../../auth/audience');
const { requirePermission } = require('../../auth/permissions');
const { requireCapability } = require('../../core/entitlements/entitlements');
const { tagGate, readGate } = require('../../auth/gateMeta');
// Publish / unpublish / groups, shared with a Solution stage's on/off.
const appAudience = require('../../appStudio/appAudience');
const studioAppStore = require('../../stores/studioAppStore');
const { HttpError } = require('../../core/http/errors');
const { sessionUser } = require('../../core/http/sessionUser');

// ── Who may BUILD an app, as opposed to use one ──────────────────────
// The mount in server/index.js gates /api/studio-apps on requireModule('apps')
// + App Studio in the organisation. Those answer "does this installation have
// App Studio?" — not "may this person build and publish with it". The
// `manage_apps` permission existed in the registry and had no enforcement site
// anywhere, so any signed-in member of an org with the capability could create
// an app and publish it to the whole organisation, or mint a public internet
// URL for it.
//
// It bites hardest on self-hosted, where beta capabilities are granted
// org-wide to every member (core/entitlements/entitlements.js), so narrowing by
// group does not help there.
//
// WHO HOLDS IT — config/orgRoles.json. The gate went in (2026-09-09) on the
// belief that the role policy already handed the permission out; it did not,
// no org role carried it, so until 2026-09-12 only a platform super-admin could
// create, save or publish an app, and an org admin arriving through the
// Nextcloud connector got "Permission 'manage_apps' required" on a blank
// New-app form. Building an app is authoring, so the three authoring roles
// (org_admin, agent_admin, agent_editor — the ones that hold manage_agents)
// carry it and a plain member does not. routes/writeGates.test.js pins both
// halves: the gate on the routes AND a grant in the policy.
//
// Applied to the WRITE and PUBLISH routes only. Reading and running an app need
// App Studio in the organisation only (server/index.js requireAppsUse): using
// what somebody else built is the ordinary case, and the runtime routes have
// their own per-app access rules.
const manageAppsPermission = requirePermission('manage_apps');
// The mount lets anyone in an organisation WITH App Studio through (requireAppsUse below), so the people
// an app is published to need no App Studio grant of their own. Building does: the role's manage_apps AND
// the person's own grant (the org admin's "App Studio" toggle for a group). server/index.js hands that gate
// in at boot (useBuildGrant); a router mounted on its own in a test builds on the permission alone, as before.
/** @type {(req: import('express').Request<{ id: string }>, res: import('express').Response, next: import('express').NextFunction) => unknown} */
let buildGrant = (_req, _res, next) => next();
// The same grant asked for ANOTHER person (may this member build an app?): set with the gate at boot.
/** @type {(userId: string) => Promise<boolean>} */
let buildGrantOf = async () => true;
/** @param {typeof buildGrant} gate */
function useBuildGrant(gate) {
    buildGrant = gate;
    buildGrantOf = async (userId) => require('../../core/entitlements/entitlements').hasCapability('app_studio', { userId });
}

/**
 * May this person build apps in the Studio at all: the role's manage_apps and their own App Studio
 * grant, the two gates every build route asks for (requireManageApps). A builder of one app needs
 * both to reach the Studio.
 * @param {string} userId
 * @returns {Promise<boolean>}
 */
async function canBuildApps(userId) {
    const { hasPermission } = require('../../auth/permissions');
    return !!userId && await hasPermission(userId, 'manage_apps') && await buildGrantOf(userId);
}
// Using an app (server/index.js mounts /api/studio-apps behind it): App Studio in the ORGANISATION. An org admin
// gives App Studio to the group that builds; everybody an app is published to opens it.
const requireAppsUse = requireCapability('app_studio', { orgWide: true });
/**
 * Both gates in one middleware: the permission first, then the grant. Tagged as the permission gate it starts
 * with, so the route walk (auth/routeContract.js) keeps reading these routes as permission-gated.
 * @param {(req: import('express').Request<{ id: string }>, res: import('express').Response, next: import('express').NextFunction) => unknown} permissionGate
 * @param {(req: import('express').Request<{ id: string }>, res: import('express').Response, next: import('express').NextFunction) => unknown} grantGate
 */
function bothGates(permissionGate, grantGate) {
    return tagGate(function requireManageApps(/** @type {import('express').Request<{ id: string }>} */ req, /** @type {import('express').Response} */ res, /** @type {import('express').NextFunction} */ next) {
        permissionGate(req, res, (/** @type {unknown} */ err) => (err ? next(err) : grantGate(req, res, next)));
    }, readGate(permissionGate) || { axis: 'rbac', anyOf: ['manage_apps', 'all'] });
}
const permissionAndGrant = bothGates(manageAppsPermission, (req, res, next) => buildGrant(req, res, next));
/**
 * The build gate: manage_apps and the grant, for everyone, a builder of the app included (both are
 * checked when someone is made a builder, and an administrator can take either away later). For a
 * builder of THIS app the decision table (appStudio/buildRights.mts) decides first: a route it
 * opens to builders goes on to the two gates, any other answers owner_only. Whether the caller
 * builds the app is a lookup in the builders list (isBuilder), not a read of the app, so an owner's
 * autosave costs no extra read of the app row. Tagged as the permission gate it starts with.
 */
const requireManageApps = tagGate(async function requireManageApps(/** @type {import('express').Request<{ id: string }>} */ req, /** @type {import('express').Response} */ res, /** @type {import('express').NextFunction} */ next) {
    if (await buildsThisApp(req) && !builderRoute(req)) throw ownerOnlyError();
    return permissionAndGrant(req, res, next);
}, readGate(manageAppsPermission) || { axis: 'rbac', anyOf: ['manage_apps', 'all'] });

/**
 * Whether the caller is a builder (not the owner) of the app the route names: a lookup in the
 * builders list first, and only for someone on it the app, to check that they are still a member of
 * its organisation (buildRoleOf). False without an app id or a session.
 * @param {import('express').Request} req
 */
async function buildsThisApp(req) {
    const appId = /** @type {{ id?: unknown }} */ (req.params ?? {}).id;
    const userId = req.session?.user?.id;
    if (typeof appId !== 'string' || !appId || !userId) return false;
    const listed = await require('../../stores/studioApp/platformStores.mts').builderStore().isBuilder(appId, userId)
        .catch((/** @type {unknown} */ e) => require('../../utils/bestEffort').fallback('routes/studioApps/access:buildsThisApp', e, false));
    if (!listed) return false;
    return await buildRoleOf(await studioAppStore.getStudioApp(appId), userId) === 'builder';
}

/**
 * Middleware for a route of an app that decides who reads it in its handler (the app itself, its
 * versions, its run log, the check): a builder of the app passes on a route the decision table
 * opens to builders and hears owner_only on any other; anyone else goes on to the handler, which
 * answers as before. The Studio router's every `/:id` route carries this gate or one of the gates
 * above (routes/studioApps/buildRights.test.js walks it).
 * @param {import('express').Request<{ id: string }>} req
 * @param {import('express').Response} _res
 * @param {import('express').NextFunction} next
 */
async function gateBuilder(req, _res, next) {
    if (await buildsThisApp(req) && !builderRoute(req)) throw ownerOnlyError();
    next();
}

/**
 * Whether the decision table opens this route to a builder.
 * @param {import('express').Request} req
 */
function builderRoute(req) {
    const route = /** @type {{ path?: unknown } | undefined} */ (req.route);
    return buildRights().builderMayUse(req.method, typeof route?.path === 'string' ? route.path : null);
}
const buildRights = () => /** @type {typeof import('../../appStudio/buildRights.mts')} */ (require('../../appStudio/buildRights.mts'));

/**
 * The refusal for someone who built this app and was taken off it (or left it), while they are still
 * a member of its organisation: 403 `no_longer_builder` with its sentence by key, so their open editor
 * says that instead of meeting the 404 of an app that is not there. Null for anyone else, a former
 * builder who left the organisation included: a stranger, who gets the 404 as before.
 * @param {{ id: string, userId: string, organizationId?: string | null } | null | undefined} app
 * @param {string | null | undefined} userId
 */
async function formerBuilderError(app, userId) {
    if (!app || !userId || app.userId === userId) return null;
    const { fallback } = require('../../utils/bestEffort');
    const was = await require('../../stores/studioApp/platformStores.mts').builderStore().wasRemoved(app.id, userId)
        .catch((/** @type {unknown} */ e) => fallback('routes/studioApps/access:formerBuilder', e, false))
        && await require('../../appStudio/buildRoleOf.mts').isMemberOfAppOrg(app, userId)
            .catch((/** @type {unknown} */ e) => fallback('routes/studioApps/access:formerBuilderOrg', e, false));
    return was ? new HttpError(403, 'no_longer_builder', 'You no longer build this app.', { msg: { key: 'studio_builders.no_longer_builder' } }) : null;
}

/** The refusal of an owner's part to a builder of the app: 403 with a code the editor words. */
function ownerOnlyError() {
    const { OWNER_ONLY } = buildRights();
    return new HttpError(403, OWNER_ONLY.code, OWNER_ONLY.message, { msg: OWNER_ONLY.msg });
}

// The orgs the caller is a MEMBER of, as a plain array for the store predicates
// (auth/audience resolveAudienceContext, memberOrgIds): a super-admin sees what is published to their
// organisations, like any member, in the list and in the single read alike.
/** @param {import('express').Request} req */
async function audienceFor(req) {
    const { userId, orgIds, memberOrgIds, userGroups } = await resolveAudienceContext(req);
    const orgIdArr = [...(memberOrgIds ?? orgIds ?? [])];
    return { userId, orgIdArr, userGroups };
}

/**
 * The refusal for a read the audience check turned down.
 *
 * A stranger gets the uniform 404 — an app must not confirm its existence to
 * someone outside its organisation. A member of the app's own organisation who
 * is simply not in the groups it was published to gets a 403 that says so:
 * they are the intended reader pool, they reached the app by an id that is
 * 122 random bits (nothing to enumerate), and once the app sits in the org's
 * Nextcloud menu its name is in front of them anyway. What they see instead of
 * "not found" is "shared with specific groups — ask the owner", which is the
 * truth and the one thing they can act on. The body carries no name and no
 * owner; a published-to-groups app reveals nothing more than that it exists.
 * @param {import('express').Response} res
 * @param {{ isPublished?: boolean, organizationId?: string | null, sharedGroups?: string[] }} app
 * @param {string[]} orgIdArr
 * @param {string[]} userGroups
 */
function refuseRead(res, app, orgIdArr, userGroups) {
    if (app.isPublished && app.organizationId && orgIdArr.includes(app.organizationId)) {
        if (!app.sharedGroups?.length || app.sharedGroups.some(id => userGroups.includes(id))) {
            return res.status(403).json({ error: "Permission 'use_apps' required" });
        }
        return res.status(403).json({
            error: 'This app is shared with specific groups in your organisation',
            code: 'not_in_audience',
        });
    }
    return res.status(404).json({ error: 'App not found' });
}

// Owner's org: primary organizationId first, then the org of their first
// org-bearing group — mirrors the entire-org publish fallback in webpages.js.
/**
 * @param {string} userId
 */
const resolveOwnerOrgId = (userId) => appAudience.resolveOwnerOrgId(userId, userStore);

// The owner's routes (triggers, tests, the check, ...): a trigger and an AI step run as the owner.
/**
 * Middleware: the app when the caller owns it, on `res.locals.ownedApp` (and `res.locals.buildRole`).
 * A builder of the app passes on a route the decision table opens to builders
 * (appStudio/buildRights.mts) and gets `owner_only` (403) on every other; anyone else gets the 404
 * of an unknown app. Before the body is read, so a stranger learns nothing from a refused body.
 * @param {import('express').Request<{ id: string }>} req
 * @param {import('express').Response} res
 * @param {import('express').NextFunction} next
 */
async function gateOwnedApp(req, res, next) {
    const app = await studioAppStore.getStudioApp(req.params.id);
    const role = await buildRoleOf(app, sessionUser(req).id);
    if (!app || !role) throw (await formerBuilderError(app, sessionUser(req).id)) ?? new HttpError(404, 'not_found', 'App not found');
    if (role === 'builder' && !builderRoute(req)) throw ownerOnlyError();
    res.locals.ownedApp = app;
    res.locals.buildRole = role;
    next();
}

/**
 * For the routes outside this router that load the app themselves (routes/studio/appDataContext.js,
 * routes/studioApps/code.mts): how the caller builds `app` on this route. 'owner', 'builder' when
 * the decision table opens the route to builders, 'refused' for a builder on an owner's route,
 * null for anyone else.
 * @param {import('express').Request} req
 * @param {{ id: string, userId: string, organizationId?: string | null } | null} app
 * @returns {Promise<'owner' | 'builder' | 'refused' | null>}
 */
async function buildAccessOf(req, app) {
    const role = await buildRoleOf(app, sessionUser(req).id);
    if (role === 'builder' && !builderRoute(req)) return 'refused';
    return role;
}

/**
 * How the caller builds this app: 'owner', 'builder' (the app-builder role, while they are still a member of the
 * app's organisation and still may build apps: manage_apps and the App Studio grant, canBuildApps), or null.
 * Every door of this router and the routes that load the app themselves (buildAccessOf) ask this, so a
 * builder who lost either reads and runs nothing as a builder, as the editor's own gates already say.
 * @param {{ id: string, userId: string, organizationId?: string | null } | null} app
 * @param {string} userId
 * @returns {Promise<'owner' | 'builder' | null>}
 */
async function buildRoleOf(app, userId) {
    // One rule for the editor, the AI builder and the Studio MCP tools (appStudio/buildRoleOf.mts).
    const role = await require('../../appStudio/buildRoleOf.mts').buildRoleOf(app, userId);
    if (role !== 'builder') return role;
    const may = await canBuildApps(userId).catch((/** @type {unknown} */ e) => require('../../utils/bestEffort').fallback('routes/studioApps/access:buildRoleOf', e, false));
    return may ? 'builder' : null;
}

/**
 * The apps `userId` builds next to their owner, still a builder on each (the role holds only
 * while they are a member of the app's organisation), without the ones they own.
 * @param {string} userId
 * @param {Array<{ id: string }>} owned
 */
async function appsBuiltBy(userId, owned) {
    const { builderStore } = require('../../stores/studioApp/platformStores.mts');
    // Best-effort: a failing lookup leaves the built apps out of the gallery, never the owned ones.
    /** @type {string[]} */
    const listed = await builderStore().appsBuiltBy(userId)
        .catch((/** @type {unknown} */ e) => require('../../utils/bestEffort').fallback('routes/studioApps/access:appsBuiltBy', e, []));
    const ids = listed.filter((/** @type {string} */ id) => !owned.some((a) => a.id === id));
    const rows = await Promise.all(ids.map((/** @type {string} */ id) => studioAppStore.getStudioApp(id)));
    const out = [];
    for (const app of rows) if (app && await buildRoleOf(app, userId) === 'builder') out.push(app);
    return out;
}

/**
 * Middleware: the app when the caller builds it, on `res.locals.buildApp`, with `res.locals.buildRole`. The owner
 * still passes requireManageApps here; a builder does not hold it and never gets it from the role (the role is per
 * app). Anything else is the 404 of an unknown app.
 */
const gateBuildableApp = tagGate(async function gateBuildableApp(/** @type {import('express').Request<{ id: string }>} */ req, /** @type {import('express').Response} */ res, /** @type {import('express').NextFunction} */ next) {
    const app = await studioAppStore.getStudioApp(req.params.id);
    const role = await buildRoleOf(app, sessionUser(req).id);
    if (!role) throw (await formerBuilderError(app, sessionUser(req).id)) ?? new HttpError(404, 'not_found', 'App not found');
    if (role === 'builder' && !builderRoute(req)) throw ownerOnlyError();
    res.locals.buildApp = app;
    res.locals.buildRole = role;
    // The owner and a builder alike still need manage_apps and the App Studio grant to build.
    if (role === 'owner') return requireManageApps(req, res, next);
    return permissionAndGrant(req, res, next);
}, { axis: 'scoped', minGrade: 'app_builder' });

module.exports = {
    requireManageApps,
    requireAppsUse,
    useBuildGrant,
    bothGates,
    gateOwnedApp,
    gateBuildableApp,
    gateBuilder,
    buildRoleOf,
    appsBuiltBy,
    buildAccessOf,
    ownerOnlyError,
    formerBuilderError,
    canBuildApps,
    audienceFor,
    refuseRead,
    resolveOwnerOrgId,
};
