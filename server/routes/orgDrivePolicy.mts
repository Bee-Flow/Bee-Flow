/**
 * The organisation's policy for connected drive folders (Nextcloud, OneDrive), mounted at /api/org/drive-policy.
 * Organisation admins only, on their own organisation; a platform admin on the organisation named by `?orgId`
 * (requirePrimaryOrgAdmin). This is organisation configuration, never instance-wide configuration.
 *
 *   GET  /                 the policy per provider, with how many people connected each shared location
 *   PUT  /                 replace one provider's policy (audited); connections of locations no longer listed go
 *   POST /disconnect-all   the kill switch: the provider off, and every connection of it in the organisation removed
 *
 * Storage, validation and the audit rows are core/documents/drives/drivePolicy.mts and driveAdmin.mts. With
 * DRIVE_CONNECTIONS_ENABLED off every route answers 404.
 */

import { createRequire } from 'node:module';
import type { NextFunction, Request, RequestHandler, Response, Router } from 'express';
import { adminDisconnectAll, adminSave, adminView } from '../core/documents/drives/driveAdmin.mts';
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
const DisconnectAllBody = bodyOf({
    provider: z.enum(['nextcloud', 'onedrive'], { error: () => 'provider is "nextcloud" or "onedrive".' }),
}, 'Disconnecting everything');

export interface OrgDrivePolicyRouterDeps {
    requirePrimaryOrgAdmin?: () => RequestHandler;
    drive?: () => DriveDeps;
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
    const limit = perUserRateLimit({ name: 'drive-policy', windowMs: 60_000, max: 30 });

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

    return router;
}

export const orgDrivePolicyRouter: Router = makeOrgDrivePolicyRouter();
