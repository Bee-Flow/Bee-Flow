/**
 * An organisation's own Investigate limits and model routing (the `swarm` chat tier), below the instance's
 * RESEARCH_* environment values. The rule (clamp to the instance, a switch only off, a tier only one the organisation
 * has a model for) is in usecases/ai/directChat/research/researchOrgLimits.mts; the row in
 * core/llm/researchOrgOverrides.mts.
 *
 * GET /:orgId   an admin of that organisation   per field `{ org, instance, effective }`, and the tier choices
 *                                               (503 when the row cannot be read)
 * PUT /:orgId   an admin of that organisation   `{ numbers?, switches?, tiers? }`, a full replace: an absent or null
 *                                               field is the instance value, `{}` resets everything -> the same view
 *
 * Mounted at /api/org-investigate (boot/orgSettingsRoutes.js). The body is closed: a misspelled field or a number
 * sent as text is a 400, never a silent save. Built by a factory so a test hands in the gates and the settings.
 */

import { createRequire } from 'node:module';
import type { Request, RequestHandler, Response, Router } from 'express';
import type { OrgResearchView, OrgSettingsInput } from '../usecases/ai/directChat/research/researchOrgLimits.mts';

const nodeRequire = createRequire(import.meta.url);
const express = nodeRequire('express') as typeof import('express');

type HttpErrorFactory = (code: string, message: string) => Error;
const { forbidden, unavailable } = nodeRequire('../core/http/errors') as { forbidden: HttpErrorFactory; unavailable: HttpErrorFactory };
const { validate } = nodeRequire('../core/http/validate') as { validate: (schemas: Record<string, unknown>) => RequestHandler };
const { bodyOf, closedObject } = nodeRequire('../core/http/schemaParts') as {
    bodyOf: (shape: Record<string, unknown>, subject?: string) => unknown;
    closedObject: (shape: Record<string, import('zod').ZodType>, subject?: string) => import('zod').ZodObject;
};
const { z } = nodeRequire('../utils/zod') as { z: typeof import('zod').z };
const log = nodeRequire('../telemetry/log') as { info: (msg: string) => void };
const limits = nodeRequire('../usecases/ai/directChat/research/researchOrgLimits.mts') as typeof import('../usecases/ai/directChat/research/researchOrgLimits.mts');

const NUMBER_TEXT = `An Investigate limit is a whole number from 0 to ${limits.MAX_ORG_NUMBER.toLocaleString('en')}, or empty for the instance value.`;
const SWITCH_TEXT = 'A switch is false (off) or empty for the instance value.';
const TIER_TEXT = 'A tier is the key of a configured tier, or empty for the default.';

const count = () => z.number({ error: NUMBER_TEXT }).int(NUMBER_TEXT).min(0, NUMBER_TEXT).max(limits.MAX_ORG_NUMBER, NUMBER_TEXT).nullable().optional();
const shapeOf = <T extends readonly string[]>(keys: T, field: () => import('zod').ZodType) => Object.fromEntries(keys.map((k) => [k, field()]));

const InvestigateBody = bodyOf({
    numbers: closedObject(shapeOf(limits.NUMBER_FIELDS, count), 'The Investigate limits').optional(),
    switches: closedObject(shapeOf(limits.SWITCH_FIELDS, () => z.boolean({ error: SWITCH_TEXT }).nullable().optional()), 'The Investigate switches').optional(),
    tiers: closedObject(shapeOf(limits.ROLE_FIELDS, () => z.string({ error: TIER_TEXT }).max(80, TIER_TEXT).nullable().optional()), 'The Investigate tiers').optional(),
}, 'The Investigate settings');

export interface InvestigateSettings {
    read: (orgId: string) => Promise<OrgResearchView>;
    save: (orgId: string, input: OrgSettingsInput, updatedBy: string | null) => Promise<OrgResearchView>;
}

export interface OrgInvestigateDeps {
    requireAuth?: RequestHandler;
    isOrgAdmin?: (req: Request, orgId: string) => boolean | Promise<boolean>;
    settings?: InvestigateSettings;
}

const ADMIN_ONLY = 'Only an admin of this organisation can see or change the Investigate limits.';

export function makeOrgInvestigateRouter(deps: OrgInvestigateDeps = {}): Router {
    const router = express.Router();
    // The real, tagged gate (auth/gateMeta.js): the route contract reads it as `auth`.
    const requireAuth = deps.requireAuth ?? (nodeRequire('../auth/permissions') as { requireAuth: RequestHandler }).requireAuth;
    const adminOf = deps.isOrgAdmin
        ?? ((req: Request, orgId: string) => (nodeRequire('../auth/permissions') as { isOrgAdminForOrg: (r: Request, o: string) => Promise<boolean> }).isOrgAdminForOrg(req, orgId));
    const settings: InvestigateSettings = deps.settings ?? {
        read: (orgId) => limits.orgResearchSettings(orgId),
        save: (orgId, input, by) => limits.saveOrgResearchSettings(orgId, input, by),
    };

    router.get('/:orgId', requireAuth, async (req: Request<{ orgId: string }>, res: Response) => {
        if (!(await adminOf(req, req.params.orgId))) throw forbidden('not_org_admin', ADMIN_ONLY);
        let view: OrgResearchView;
        try {
            view = await settings.read(req.params.orgId);
        } catch {
            throw unavailable('investigate_settings_unavailable', 'The Investigate limits could not be read. Try again in a moment.');
        }
        res.json(view);
    });

    router.put('/:orgId', requireAuth, validate({ body: InvestigateBody }), async (req: Request<{ orgId: string }>, res: Response) => {
        const { orgId } = req.params;
        if (!(await adminOf(req, orgId))) throw forbidden('not_org_admin', ADMIN_ONLY);
        const by = (req.session as { user?: { id?: string } } | undefined)?.user?.id ?? null;
        const view = await settings.save(orgId, req.body as OrgSettingsInput, by);
        log.info(`[OrgInvestigate] org ${orgId}: Investigate limits saved`);
        res.json(view);
    });

    return router;
}

export const orgInvestigateRouter: Router = makeOrgInvestigateRouter();
