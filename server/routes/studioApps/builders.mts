/**
 * The app-builder role of an app: the people who build it next to its owner.
 *
 *   GET    /:id/builders            the owner and the builders, with name and e-mail, and the people of the app's
 *                                    organisation by id and name, for a person picker (owner and builders)
 *   POST   /:id/builders            the owner adds a member of the app's organisation who can build apps in the
 *                                    Studio { userId }; the new builder gets a notification with a link to the app.
 *                                    A member who cannot use the Studio yet is refused (422 cannot_build) with what an
 *                                    administrator gives them first
 *   DELETE /:id/builders/:userId    the owner removes a builder, who gets a notification; a builder may leave.
 *                                    Someone removed hears `no_longer_builder` (403) on the app's building routes
 *                                    from then on, so an editor they still have open says so
 *
 * A builder changes screens, actions and data model objects; what only the owner may change waits
 * for the owner (appStudio/ownerOnlyChanges.mts). The role is per app and never carries the
 * manage_apps permission. Everyone else gets the 404 of an unknown app.
 */

import { createRequire } from 'node:module';
import type { Request, RequestHandler, Response, Router } from 'express';
import type { BuilderStore } from '../../stores/studioApp/builders.mts';

const nodeRequire = createRequire(import.meta.url);
const express = nodeRequire('express') as typeof import('express');
const { validate } = nodeRequire('../../core/http/validate') as { validate: (schemas: Record<string, unknown>) => RequestHandler };
type SchemaParts = {
    worded: (message: string) => import('zod').ZodString;
    bodyOf: (shape: Record<string, unknown>, subject?: string) => unknown;
    closedObject: (shape: Record<string, unknown>, subject?: string) => unknown;
};
const { worded, bodyOf, closedObject } = nodeRequire('../../core/http/schemaParts') as SchemaParts;
const { HttpError } = nodeRequire('../../core/http/errors') as { HttpError: new (status: number, code: string, message: string, details?: unknown) => Error };

type App = { id: string; userId: string; name?: string | null; organizationId?: string | null };
type UserRow = { id: string; displayName?: string | null; firstName?: string | null; lastName?: string | null; username?: string | null; email?: string | null; organizationId?: string | null; groups?: unknown } | null;

/** The name a person shows with in the product (display name, else first and last name, else username). */
function nameOf(u: UserRow): string | null {
    if (!u) return null;
    const { displayNameOf } = nodeRequire('../../core/documents/documentPeople') as { displayNameOf: (u: object) => unknown };
    const name = displayNameOf(u);
    return typeof name === 'string' && name.trim() ? name.trim() : null;
}
type Users = {
    getUser: (id: string) => Promise<UserRow>;
    getAllGroups: () => Promise<Array<{ id: string; organizationId?: string | null }>>;
    getOrgMembersForDirectory?: (orgId: string) => Promise<Array<{ id: string; displayName?: string | null; username?: string | null }>>;
};

const ID_TEXT = 'id is the app id.';
const USER_TEXT = 'userId is the id of a person in the app\'s organisation.';
const AppParams = closedObject({ id: worded(ID_TEXT).min(1, ID_TEXT).max(200, ID_TEXT) }, 'An app address');
const BuilderParams = closedObject({
    id: worded(ID_TEXT).min(1, ID_TEXT).max(200, ID_TEXT),
    userId: worded(USER_TEXT).min(1, USER_TEXT).max(200, USER_TEXT),
}, 'A builder address');
const AddBody = bodyOf({ userId: worded(USER_TEXT).min(1, USER_TEXT).max(200, USER_TEXT) }, 'A builder');

export interface BuildersRouteDeps {
    requireAuth?: RequestHandler;
    requireManageApps?: RequestHandler;
    gateOwnedApp?: RequestHandler;
    gateBuildableApp?: RequestHandler;
    builders?: () => BuilderStore;
    users?: () => Users;
    ownerOrgOf?: (app: App) => Promise<string | null>;
    audit?: (action: string, app: App, actorId: string, details: Record<string, unknown>) => Promise<void>;
    userOf?: (req: Request) => string;
    /** Whether a person can build apps in the Studio at all (routes/studioApps/access.js canBuildApps). */
    canBuild?: (userId: string) => Promise<boolean>;
    /** Tell the new builder (appStudio/buildNotices.mts). */
    addedNotice?: (app: App, builderId: string, byId: string) => Promise<void>;
    /** Tell the builder the owner took off the app (appStudio/buildNotices.mts). */
    removedNotice?: (app: App, builderId: string, byId: string) => Promise<void>;
}

export function makeBuildersRouter(deps: BuildersRouteDeps = {}): Router {
    const router = express.Router();
    const access = (): Record<string, RequestHandler> & { resolveOwnerOrgId: (id: string) => Promise<string | null> } => nodeRequire('./access');
    const requireAuth: RequestHandler = deps.requireAuth || (nodeRequire('../../auth/permissions') as { requireAuth: RequestHandler }).requireAuth;
    const requireManageApps: RequestHandler = deps.requireManageApps || access().requireManageApps;
    const gateOwnedApp: RequestHandler = deps.gateOwnedApp || access().gateOwnedApp;
    const gateBuildableApp: RequestHandler = deps.gateBuildableApp || access().gateBuildableApp;
    const builders = deps.builders || ((): BuilderStore => (nodeRequire('../../stores/studioApp/platformStores.mts') as { builderStore: () => BuilderStore }).builderStore());
    const users = deps.users || ((): Users => nodeRequire('../../stores/userStore') as Users);
    const ownerOrgOf = deps.ownerOrgOf || (async (app: App): Promise<string | null> => app.organizationId || access().resolveOwnerOrgId(app.userId));
    const audit = deps.audit || ((action: string, app: App, actorId: string, details: Record<string, unknown>) =>
        (nodeRequire('../../appStudio/buildAudit.mts') as typeof import('../../appStudio/buildAudit.mts')).recordBuildEvent(action, app, actorId, details));
    const userOf = deps.userOf || ((req: Request): string => (nodeRequire('../../core/http/sessionUser') as { sessionUser: (r: Request) => { id: string } }).sessionUser(req).id);
    const { BUILD_AUDIT } = nodeRequire('../../appStudio/buildAudit.mts') as typeof import('../../appStudio/buildAudit.mts');
    const canBuild = deps.canBuild || ((id: string) => (nodeRequire('./access') as { canBuildApps: (id: string) => Promise<boolean> }).canBuildApps(id));
    const addedNotice = deps.addedNotice || ((app: App, builderId: string, byId: string) =>
        (nodeRequire('../../appStudio/buildNotices.mts') as typeof import('../../appStudio/buildNotices.mts')).builderAdded({ ...app, name: app.name ?? null }, builderId, byId));
    const removedNotice = deps.removedNotice || ((app: App, builderId: string, byId: string) =>
        (nodeRequire('../../appStudio/buildNotices.mts') as typeof import('../../appStudio/buildNotices.mts')).builderRemoved({ ...app, name: app.name ?? null }, builderId, byId));

    const person = async (id: string, role: 'owner' | 'builder', extra: Record<string, unknown> = {}) => {
        const u = await users().getUser(id);
        return { userId: id, role, name: nameOf(u), email: u?.email ?? null, ...extra };
    };

    router.get('/:id/builders', requireAuth, gateBuildableApp, validate({ params: AppParams }), async (_req: Request, res: Response) => {
        const app = res.locals.buildApp as App;
        const rows = await builders().listBuilders(app.id);
        // The people of the app's organisation by id and name only (never an e-mail), so the owner
        // picks a person by name even without the administrator's directory.
        const orgId = await ownerOrgOf(app);
        const members = orgId && users().getOrgMembersForDirectory ? await users().getOrgMembersForDirectory!(orgId) : [];
        res.json({
            role: res.locals.buildRole,
            people: [await person(app.userId, 'owner'), ...await Promise.all(rows.map((b) => person(b.userId, 'builder', { addedAt: b.addedAt })))],
            directory: members.map((m) => ({ id: m.id, name: (m.displayName || m.username || m.id) })),
        });
    });

    router.post('/:id/builders', requireAuth, requireManageApps, gateOwnedApp, validate({ params: AppParams, body: AddBody }), async (req: Request, res: Response) => {
        const app = res.locals.ownedApp as App;
        const userId = String((req.body as { userId: string }).userId);
        if (userId === app.userId) throw new HttpError(400, 'owner_is_builder', 'The owner already builds this app.');
        const orgId = await ownerOrgOf(app);
        const [user, groups] = await Promise.all([users().getUser(userId), users().getAllGroups()]);
        const { isMemberOfOrg } = nodeRequire('../../auth/orgMembership') as { isMemberOfOrg: (u: UserRow, g: unknown[], org: string | null) => boolean };
        if (!user || !isMemberOfOrg(user, groups, orgId)) throw new HttpError(400, 'not_in_organisation', 'Only a member of the app\'s organisation can build it.');
        // A builder works in the Studio: someone whose role or grant does not open it would get a role they cannot use.
        if (!await canBuild(userId)) {
            const name = nameOf(user) || user.email || '';
            throw new HttpError(422, 'cannot_build', `${name} cannot use the App Studio yet. An administrator first gives them a role that builds apps, and App Studio for their group.`, { msg: { key: 'studio_builders.cannot_build', values: { name } } });
        }
        const added = await builders().addBuilder(app.id, userId, userOf(req));
        if (added) {
            await audit(BUILD_AUDIT.BUILDER_ADDED, app, userOf(req), { builderId: userId });
            await addedNotice(app, userId, userOf(req));
        }
        res.status(added ? 201 : 200).json({ added, builder: await person(userId, 'builder') });
    });

    router.delete('/:id/builders/:userId', requireAuth, gateBuildableApp, validate({ params: BuilderParams }), async (req: Request, res: Response) => {
        const app = res.locals.buildApp as App;
        const target = String(req.params.userId);
        if (res.locals.buildRole !== 'owner' && target !== userOf(req)) {
            throw (nodeRequire('./access') as { ownerOnlyError: () => Error }).ownerOnlyError();
        }
        const removed = await builders().removeBuilder(app.id, target);
        if (!removed) throw new HttpError(404, 'not_found', 'This person does not build the app.');
        await audit(BUILD_AUDIT.BUILDER_REMOVED, app, userOf(req), { builderId: target });
        await removedNotice(app, target, userOf(req));
        res.json({ removed: true });
    });

    return router;
}
