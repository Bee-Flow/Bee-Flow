/**
 * The organisation a self-scoped ("/me") access route of
 * auth/admin/featureAccessRoutes.js acts on, and whether the caller may act on it.
 *
 *   - platform admin (resolveUserOrgIds answers null): the organisation named
 *     by `?orgId` (unknown: 404). Without one, the first existing organisation
 *     (the panels that write here send no `?orgId` yet).
 *   - anyone else: the first of their organisations (resolveUserOrgIds);
 *     `?orgId` may name only that one (any other: 403).
 *   - no organisation: null.
 *
 * The caller may act when they hold org_admin IN that organisation (a grant
 * from a group of another organisation does not count). Without an
 * organisation nothing of one is read or changed, so org_admin held anywhere
 * is enough there.
 *
 * Built by featureAccessRoutes.js with the real collaborators (auth/permissions.js).
 */

import { createRequire } from 'node:module';
import { namedOrgIdOf } from '../adminOrg.mts';

const nodeRequire = createRequire(import.meta.url);

type HttpErrorCtor = new (status: number, code: string, message?: string) => Error;
const { HttpError } = nodeRequire('../../shared/httpErrors.js') as { HttpError: HttpErrorCtor };
const { fallback } = nodeRequire('../../utils/bestEffort.js') as { fallback: <T>(where: string, err: unknown, value: T) => T };

// Structural request/response types instead of 'express', as in auth/adminOrg.mts.
export type ManagedOrgRequest = {
    session?: {
        isAdmin?: boolean;
        user?: { id?: string; role?: string; [key: string]: unknown };
        [key: string]: unknown;
    };
    query?: Record<string, unknown>;
};
export type ManagedOrgResponse = { status(code: number): { json(body: unknown): unknown } };

export type ManagedOrgDeps = {
    /** null for a platform admin, else the caller's organisations in order. */
    resolveUserOrgIds: (req: ManagedOrgRequest) => Promise<Set<string> | null>;
    /** auth/adminOrg.mts resolveChosenOrgId. */
    resolveChosenOrgId: (req: ManagedOrgRequest, ownOrgId: string | null) => Promise<string | null>;
    resolvePermissionsByOrg: (userId: string, session: unknown) => Promise<{ holds: (permission: string, orgId: string) => boolean }>;
    getUserPermissions: (userId: string, session: unknown) => Promise<string[]>;
    getAllOrganizations: () => Promise<Array<{ id: string }> | null | undefined>;
};

export function createManagedOrg(deps: ManagedOrgDeps) {
    /** The organisation the route acts on; throws HttpError 400, 403 or 404. */
    async function managedOrgId(req: ManagedOrgRequest, _opts?: { write: boolean }): Promise<string | null> {
        const userOrgIds = await deps.resolveUserOrgIds(req);
        if (userOrgIds !== null) {
            return deps.resolveChosenOrgId(req, userOrgIds.size > 0 ? Array.from(userOrgIds)[0] : null);
        }
        if (namedOrgIdOf(req)) {
            const named = await deps.resolveChosenOrgId(req, null);
            if (!named) throw new HttpError(400, 'organization_required', 'Name the organisation to change with ?orgId.');
            return named;
        }
        const all = await deps.getAllOrganizations().catch((e: unknown) => fallback('featureAccess:list-orgs', e, []));
        return Array.isArray(all) && all.length > 0 ? all[0].id : null;
    }

    /** May the caller act on `orgId`? Answers 401/403 itself and returns false. */
    async function requireOrgAdminOf(req: ManagedOrgRequest, res: ManagedOrgResponse, orgId: string | null): Promise<boolean> {
        const userId = req.session?.user?.id;
        if (!userId) { res.status(401).json({ error: 'Not authenticated' }); return false; }
        if (req.session?.isAdmin || req.session?.user?.role === 'admin') return true;
        if (orgId) {
            if ((await deps.resolvePermissionsByOrg(userId, req.session)).holds('org_admin', orgId)) return true;
        } else {
            const perms = await deps.getUserPermissions(userId, req.session);
            if (perms.includes('all') || perms.includes('org_admin')) return true;
        }
        res.status(403).json({ error: 'Organization admin access required' });
        return false;
    }

    return { managedOrgId, requireOrgAdminOf };
}
