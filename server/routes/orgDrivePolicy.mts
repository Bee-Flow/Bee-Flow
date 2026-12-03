/**
 * The organisation's policy for connected drive folders (Nextcloud, OneDrive), mounted at /api/org/drive-policy.
 * Organisation admins only, on their own organisation; a platform admin on the organisation named by `?orgId`
 * (requirePrimaryOrgAdmin). This is organisation configuration, never instance-wide configuration.
 *
 *   GET  /                 the policy per provider, with how many people connected each shared location
 *   PUT  /                 replace one provider's policy (audited); connections of locations no longer listed go
 *   POST /disconnect-all   the kill switch: the provider off, and every connection of it in the organisation removed
 *   GET  /browse           the folder picker for a shared location: the admin's own drive account, one level, folders
 *                          only (their own organisation only: it lists with their own credential)
 *
 * Storage, validation and the audit rows are core/documents/drives/drivePolicy.mts and driveAdmin.mts. With
 * DRIVE_CONNECTIONS_ENABLED off every route answers 404.
 */

import { createRequire } from 'node:module';
import type { NextFunction, Request, RequestHandler, Response, Router } from 'express';
import { adminDisconnectAll, adminSave, adminView } from '../core/documents/drives/driveAdmin.mts';
import { adminBrowse, type AdminBrowseQuery } from '../core/documents/drives/driveAdminBrowse.mts';
import { MAX_ID } from '../core/documents/drives/drivePolicy.mts';
import { retryAfterOnError } from './driveConnections.mts';
import { defaultDriveDeps, type DriveDeps } from '../core/documents/drives/driveDeps.mts';
import { drivesEnabled } from '../core/documents/drives/driveLimits.mts';
import { ProviderPolicyBody, type DriveProvider, type ProviderPolicyInput } from '../core/documents/drives/drivePolicy.mts';

const nodeRequire = createRequire(import.meta.url);
const express = nodeRequire('express') as typeof import('express');
const { HttpError } = nodeRequire('../core/http/errors.js') as { HttpError: new (status: number, code: string, message: string) => Error };
const { validate } = nodeRequire('../core/http/validate.js') as { validate: (schemas: Record<string, unknown>) => RequestHandler };
const { bodyOf, queryOf } = nodeRequire('../core/http/schemaParts.js') as {
    bodyOf: <S extends import('zod').ZodRawShape>(shape: S, subject?: string) => import('zod').ZodType;
    queryOf: <S extends import('zod').ZodRawShape>(shape: S, subject?: string) => import('zod').ZodType;
};
const { z } = nodeRequire('../utils/zod.js') as { z: typeof import('zod').z };
const { perUserRateLimit } = nodeRequire('../utils/perUserRateLimit.js') as {
    perUserRateLimit: (opts: { windowMs: number; max: number; name: string }) => RequestHandler;
};

// `orgId` is the organisation a platform admin chose in the admin dashboard; requirePrimaryOrgAdmin reads it and
// refuses it from anyone else.
const OrgQuery = queryOf({ orgId: z.string().max(80).optional() }, 'The drive policy');
const DisconnectAllBody = bodyOf({ provider: z.enum(['nextcloud', 'onedrive'], { error: () => 'provider is "nextcloud" or "onedrive".' }) }, 'Disconnecting everything');

const PROVIDER = () => z.enum(['nextcloud', 'onedrive'], { error: () => 'provider is "nextcloud" or "onedrive".' });
const REF = (what: string) => z.string({ error: `${what} is text.` }).max(MAX_ID, `${what} is too long.`);
const BrowseQuery = queryOf({
    orgId: z.string().max(80).optional(),
    provider: PROVIDER(),
    parent: REF('parent').optional(),
    drive: REF('drive').optional(),
    view: z.enum(['mine', 'shared'], { error: () => 'view is "mine" or "shared".' }).optional(),
    page: z.string({ error: 'page is the token of the previous answer.' }).max(8192, 'That page token is too long.').optional(),
}, 'The folder picker');

export interface OrgDrivePolicyRouterDeps {
    requirePrimaryOrgAdmin?: () => RequestHandler;
    drive?: () => DriveDeps;
    /** The caller's own organisation, or null. */
    homeOrgOf?: (req: Request) => Promise<string | null>;
}

async function realHomeOrg(req: Request): Promise<string | null> {
    const { orgScope } = nodeRequire('../auth/orgScope.js') as { orgScope: (r: Request, o: { strict: boolean }) => Promise<{ homeOrgId: string | null }> };
    return (await orgScope(req, { strict: true })).homeOrgId;
}

type AdminReq<B = unknown> = Request<Record<string, string>, unknown, B> & { primaryOrgId?: string; session?: { user?: { id?: string } } };

function orgAndActor(req: AdminReq): { orgId: string; actorId: string } {
    const orgId = req.primaryOrgId;
    const actorId = req.session?.user?.id;
    if (!orgId || !actorId) throw new HttpError(403, 'org_admin_required', 'Organization admin access required');
    return { orgId, actorId };
}

export function makeOrgDrivePolicyRouter(deps: OrgDrivePolicyRouterDeps = {}): Router {
    const router = express.Router();
    const requirePrimaryOrgAdmin = deps.requirePrimaryOrgAdmin
        || (nodeRequire('../auth/permissions.js') as { requirePrimaryOrgAdmin: () => RequestHandler }).requirePrimaryOrgAdmin;
    const drive = deps.drive || defaultDriveDeps;
    const homeOrgOf = deps.homeOrgOf || realHomeOrg;
    const limit = perUserRateLimit({ name: 'drive-policy', windowMs: 60_000, max: 30 });
    const browseLimit = perUserRateLimit({ name: 'drive-policy-browse', windowMs: 60_000, max: 240 });

    router.use((_req: Request, _res: Response, next: NextFunction) => {
        if (!drivesEnabled()) return next(new HttpError(404, 'not_found', 'Not found'));
        return next();
    });

    router.get('/', requirePrimaryOrgAdmin(), validate({ query: OrgQuery }), async (req: AdminReq, res: Response) => {
        res.json(await adminView(drive(), orgAndActor(req).orgId));
    });

    router.put('/', requirePrimaryOrgAdmin(), limit, validate({ query: OrgQuery, body: ProviderPolicyBody }), async (req: AdminReq<ProviderPolicyInput>, res: Response) => {
        const { orgId, actorId } = orgAndActor(req);
        res.json(await adminSave(drive(), orgId, actorId, req.body));
    });

    router.post('/disconnect-all', requirePrimaryOrgAdmin(), limit, validate({ query: OrgQuery, body: DisconnectAllBody }), async (req: AdminReq<{ provider: DriveProvider }>, res: Response) => {
        const { orgId, actorId } = orgAndActor(req);
        res.json(await adminDisconnectAll(drive(), orgId, actorId, req.body.provider));
    });

    router.get('/browse', requirePrimaryOrgAdmin(), browseLimit, validate({ query: BrowseQuery }), async (req: AdminReq, res: Response) => {
        const { orgId, actorId } = orgAndActor(req);
        if ((await homeOrgOf(req)) !== orgId) {
            throw new HttpError(409, 'drive_browse_own_org_only', 'Folders are chosen with your own drive account, so only in your own organisation.');
        }
        const { orgId: _named, ...query } = req.query as unknown as AdminBrowseQuery & { orgId?: string };
        res.json(await adminBrowse(drive(), { userId: actorId, orgId }, query));
    });

    router.use(retryAfterOnError);
    return router;
}

export const orgDrivePolicyRouter: Router = makeOrgDrivePolicyRouter();
