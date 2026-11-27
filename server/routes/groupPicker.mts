/**
 * GET /api/groups/picker — the groups a sharing picker offers: publishing an agent to a group, sharing a meeting note
 * or a document with one. The group directory (GET /auth/groups) is for those who manage users and refuses everyone
 * else, so a member's picker used to show no groups at all and leave only "nobody" or "the whole organisation".
 *
 * Who sees what: a member, the groups they are in; someone who manages agents, users or the organisation (or holds
 * `all`), every group of their organisation; a platform administrator, every group. Never another organisation's
 * groups, and only `id`, `name` and the organisation: what a picker shows and filters on, nothing of the group's
 * permissions or directory links.
 */

import { createRequire } from 'node:module';
import type { Request, Response, NextFunction, RequestHandler } from 'express';

const nodeRequire = createRequire(import.meta.url);
const express = nodeRequire('express') as typeof import('express');
const { validate } = nodeRequire('../core/http/validate.js') as { validate: (s: { query?: unknown }) => RequestHandler };
const { queryOf } = nodeRequire('../core/http/schemaParts.js') as { queryOf: (shape: Record<string, unknown>, what: string) => unknown };

interface GroupRow { id: string; name?: string | null; organizationId?: string | null }
interface UserRow { id: string; groups?: unknown }

export interface GroupPickerDeps {
    getAllGroups: () => Promise<GroupRow[]>;
    getUser: (id: string) => Promise<UserRow | null>;
    getUserPermissions: (userId: string, session: unknown) => Promise<string[]>;
    /** The organisations the caller belongs to; null for a platform administrator (auth/permissions resolveUserOrgIds). */
    resolveUserOrgIds: (req: Request) => Promise<Set<string> | null>;
    requireAuth: RequestHandler;
}

/** Who may pick from every group of their organisation. */
const SEES_ALL_OF_ORG = ['all', 'org_admin', 'manage_agents', 'manage_users', 'admin_security'];

/** A user's groups as stored: an array, or its JSON text. */
function groupIdsOf(user: UserRow | null): Set<string> {
    const raw = user?.groups;
    let list: unknown = raw;
    if (typeof raw === 'string') {
        try { list = JSON.parse(raw); } catch { list = []; }
    }
    return new Set(Array.isArray(list) ? list.filter((id): id is string => typeof id === 'string') : []);
}

function defaults(): GroupPickerDeps {
    const userStore = nodeRequire('../stores/userStore.js') as Pick<GroupPickerDeps, 'getAllGroups' | 'getUser'>;
    const permissions = nodeRequire('../auth/permissions.js') as Pick<GroupPickerDeps, 'getUserPermissions' | 'resolveUserOrgIds' | 'requireAuth'>;
    return {
        getAllGroups: () => userStore.getAllGroups(),
        getUser: (id) => userStore.getUser(id),
        getUserPermissions: (id, session) => permissions.getUserPermissions(id, session),
        resolveUserOrgIds: (req) => permissions.resolveUserOrgIds(req),
        requireAuth: permissions.requireAuth,
    };
}

/** The groups this caller may pick, by name. */
export async function pickableGroups(req: Request, deps: Omit<GroupPickerDeps, 'requireAuth'>): Promise<Array<{ id: string; name: string; organizationId: string | null }>> {
    const session = req.session as unknown as { isAdmin?: boolean; user: { id: string; role?: string } };
    const userId = session.user.id;
    const platformAdmin = !!session.isAdmin || session.user.role === 'admin';
    const groups = await deps.getAllGroups();
    let pickable: GroupRow[];
    if (platformAdmin) {
        pickable = groups;
    } else {
        const orgIds = (await deps.resolveUserOrgIds(req)) ?? new Set<string>();
        const inOrg = groups.filter((g) => !!g.organizationId && orgIds.has(g.organizationId));
        const perms = await deps.getUserPermissions(userId, req.session);
        if (perms.some((p) => SEES_ALL_OF_ORG.includes(p))) {
            pickable = inOrg;
        } else {
            const mine = groupIdsOf(await deps.getUser(userId));
            pickable = inOrg.filter((g) => mine.has(g.id));
        }
    }
    return pickable
        .map((g) => ({ id: g.id, name: g.name || g.id, organizationId: g.organizationId ?? null }))
        .sort((a, b) => a.name.localeCompare(b.name));
}

export function makeGroupPickerRouter(over: Partial<GroupPickerDeps> = {}) {
    const deps: GroupPickerDeps = { ...defaults(), ...over };
    const router = express.Router();
    router.get('/', deps.requireAuth, validate({ query: queryOf({}, 'The group picker') }), async (req: Request, res: Response, _next: NextFunction) => {
        // A bare list, the shape of GET /auth/groups, so a picker reads either the same way.
        res.json(await pickableGroups(req, deps));
    });
    return router;
}

