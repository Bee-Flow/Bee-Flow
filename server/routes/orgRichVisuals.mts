/**
 * The organisation switch "rich visuals in chat" (core/conversation/richVisualsSetting.mts holds the storage and the
 * rule; this router reads and writes it).
 *
 * GET /:orgId   a member of the organisation   `{ enabled, configured }` (503 when it cannot be read)
 * PUT /:orgId   an admin of that organisation  `{ enabled }` -> the same shape
 *
 * Mounted at /api/org-rich-visuals (boot/orgSettingsRoutes.js). The body is closed and the switch required: the
 * STRING "false" is a 400, never a silent save. Built by a factory so a test hands in the gates and the store.
 */

import { createRequire } from 'node:module';
import type { Request, RequestHandler, Response, Router } from 'express';
import type { RichVisualsSetting } from '../core/conversation/richVisualsSetting.mts';

const nodeRequire = createRequire(import.meta.url);
const express = nodeRequire('express') as typeof import('express');

type HttpErrorFactory = (code: string, message: string) => Error;
const { forbidden, unavailable } = nodeRequire('../core/http/errors') as { forbidden: HttpErrorFactory; unavailable: HttpErrorFactory };
const { validate } = nodeRequire('../core/http/validate') as { validate: (schemas: Record<string, unknown>) => RequestHandler };
const { bodyOf } = nodeRequire('../core/http/schemaParts') as { bodyOf: (shape: Record<string, unknown>, subject?: string) => unknown };
const { z } = nodeRequire('../utils/zod') as { z: typeof import('zod').z };
const log = nodeRequire('../telemetry/log') as { info: (msg: string) => void };

const RichVisualsBody = bodyOf({
    enabled: z.boolean({ error: 'enabled is true or false: may the AI and MCP apps draw HTML visuals in chat?' }),
}, 'The rich visuals setting');

export interface RichVisualsStore {
    readRichVisuals: (orgId: string) => Promise<RichVisualsSetting>;
    saveRichVisuals: (orgId: string, enabled: boolean, updatedBy: string | null) => Promise<RichVisualsSetting>;
}

export interface OrgRichVisualsDeps {
    requireAuth?: RequestHandler;
    /** The caller's organisations; null = every organisation (a super admin). */
    resolveUserOrgIds?: (req: Request) => Set<string> | null | Promise<Set<string> | null>;
    isOrgAdmin?: (req: Request, orgId: string) => boolean | Promise<boolean>;
    store?: RichVisualsStore;
}

export function makeOrgRichVisualsRouter(deps: OrgRichVisualsDeps = {}): Router {
    const router = express.Router();
    // The real, tagged gate (auth/gateMeta.js): the route contract reads it as `auth`.
    const requireAuth = deps.requireAuth ?? (nodeRequire('../auth/permissions') as { requireAuth: RequestHandler }).requireAuth;
    const orgIdsOf = deps.resolveUserOrgIds
        ?? ((req: Request) => (nodeRequire('../auth') as { resolveUserOrgIds: (r: Request) => Promise<Set<string> | null> }).resolveUserOrgIds(req));
    const adminOf = deps.isOrgAdmin
        ?? ((req: Request, orgId: string) => (nodeRequire('../auth/permissions') as { isOrgAdminForOrg: (r: Request, o: string) => Promise<boolean> }).isOrgAdminForOrg(req, orgId));
    const store = (): RichVisualsStore => deps.store ?? (nodeRequire('../core/conversation/richVisualsSetting.mts') as RichVisualsStore);

    router.get('/:orgId', requireAuth, async (req: Request<{ orgId: string }>, res: Response) => {
        const orgIds = await orgIdsOf(req);
        if (orgIds !== null && !orgIds?.has(req.params.orgId)) throw forbidden('not_org_member', 'You are not a member of this organisation.');
        let setting: RichVisualsSetting;
        try {
            setting = await store().readRichVisuals(req.params.orgId);
        } catch {
            throw unavailable('rich_visuals_unavailable', 'The rich visuals setting could not be read. Try again in a moment.');
        }
        res.json(setting);
    });

    router.put('/:orgId', requireAuth, validate({ body: RichVisualsBody }), async (req: Request<{ orgId: string }>, res: Response) => {
        const { orgId } = req.params;
        if (!(await adminOf(req, orgId))) throw forbidden('not_org_admin', 'Only an admin of this organisation can switch rich visuals in chat.');
        const { enabled } = req.body as { enabled: boolean };
        const by = (req.session as { user?: { id?: string } } | undefined)?.user?.id ?? null;
        const saved = await store().saveRichVisuals(orgId, enabled, by);
        log.info(`[OrgRichVisuals] org ${orgId}: rich visuals in chat ${enabled ? 'ON' : 'off'}`);
        res.json(saved);
    });

    return router;
}

export const orgRichVisualsRouter: Router = makeOrgRichVisualsRouter();
