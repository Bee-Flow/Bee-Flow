/**
 * App Studio: an organisation's warehouse declaration (appStudio/warehouse/), mounted at
 * /api/studio-warehouse (index.js). The app routes of the warehouse live in studioWarehouse.mts,
 * at /api/studio-apps: one router per file, so the route sweep reads each under its own mount.
 *
 *   GET  /orgs/:orgId/declaration   200 { text, version, tier, required, accepted, acceptedAt, available, code }
 *   POST /orgs/:orgId/declaration   the same, after the administrator accepted it (audited)
 *
 * The declaration is an organisation administrator's: sign-in and requireOrgAdmin on `:orgId`,
 * then the named limiter STUDIO_WH_DECLARATION_RPM.
 */

import { createRequire } from 'node:module';
import type { Request, Response, Router } from 'express';
import type { ServiceDeps } from '../appStudio/warehouse/warehouseService.mts';
import { NoBody, idOf, limiterOf, type Handler } from './studioWarehouse.mts';

const nodeRequire = createRequire(import.meta.url);

type Service = typeof import('../appStudio/warehouse/warehouseService.mts');

const express = nodeRequire('express') as typeof import('express');
const { validate } = nodeRequire('../core/http/validate.js') as { validate: (schemas: Record<string, unknown>) => Handler };
const { closedObject } = nodeRequire('../core/http/schemaParts.js') as typeof import('../core/http/schemaParts.js');

const ORG_TEXT = 'orgId is the id of an organisation.';
const OrgParams = closedObject({ orgId: idOf(ORG_TEXT) }, 'An organisation address');

/** The identity gates of the declaration routes; a test passes its own. */
export type OrgGates = { requireAuth: Handler; requireOrgAdmin: Handler };

function defaultGates(): OrgGates {
    const { requireAuth } = nodeRequire('../auth/permissions.js') as { requireAuth: Handler };
    const { requireOrgAdmin } = nodeRequire('../auth/permissionsOrgGates.js') as { requireOrgAdmin: (p: string) => Handler };
    return { requireAuth, requireOrgAdmin: requireOrgAdmin('orgId') };
}

const userIdOf = (req: Request): string => String((req.session as unknown as { user?: { id?: string } })?.user?.id || '');

/** The router, with its service and gates injectable for a test. */
export function warehouseOrgRouter({ service, serviceDeps, gates = defaultGates(), limiter = limiterOf('declaration') }: {
    service?: Service; serviceDeps?: ServiceDeps; gates?: OrgGates; limiter?: Handler;
} = {}): Router {
    const s = service ?? (nodeRequire('../appStudio/warehouse/warehouseService.mts') as Service);
    const { requireAuth, requireOrgAdmin } = gates;
    const router = express.Router();
    router.get('/orgs/:orgId/declaration', requireAuth, requireOrgAdmin, limiter, validate({ params: OrgParams }),
        async (req: Request, res: Response) => { res.json(await s.orgDeclaration(String(req.params.orgId), serviceDeps)); });
    router.post('/orgs/:orgId/declaration', requireAuth, requireOrgAdmin, limiter, express.json({ limit: '1mb' }), validate({ params: OrgParams, body: NoBody }),
        async (req: Request, res: Response) => { res.json(await s.acceptOrgDeclaration(String(req.params.orgId), userIdOf(req), serviceDeps)); });
    return router;
}

export const studioWarehouseOrgRouter = warehouseOrgRouter();
