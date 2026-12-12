/**
 * The organisation's minimum policy for the check before an app is published (appStudio/goLive/
 * policy.mts holds the storage and the rule; this router reads and writes it).
 *
 * GET /:orgId   a member of the organisation   `{ minimum, updatedAt, updatedBy }` (minimum null: no minimum)
 * PUT /:orgId   an admin of that organisation  `{ minimum: 'off' | 'warn' | 'block' | null }` -> the same shape
 *
 * An app can only be stricter than this minimum. Mounted at /api/org-app-golive
 * (boot/orgSettingsRoutes.js). A change is audited, a lowering flagged. Built by a factory so a
 * test hands in the gates, the config store and the audit.
 */

import { createRequire } from 'node:module';
import type { Request, RequestHandler, Response, Router } from 'express';

const nodeRequire = createRequire(import.meta.url);
const express = nodeRequire('express') as typeof import('express');

type HttpErrorFactory = (code: string, message: string) => Error;
const { forbidden, unavailable } = nodeRequire('../core/http/errors') as { forbidden: HttpErrorFactory; unavailable: HttpErrorFactory };
const { validate } = nodeRequire('../core/http/validate') as { validate: (schemas: Record<string, unknown>) => RequestHandler };
const { bodyOf, choice } = nodeRequire('../core/http/schemaParts') as { bodyOf: (shape: Record<string, unknown>, subject?: string) => unknown; choice: (values: string[], message: string) => import('zod').ZodType };

const POLICY_TEXT = 'minimum is off, warn or block, or null for no minimum.';
const MinimumBody = bodyOf({ minimum: choice(['off', 'warn', 'block'], POLICY_TEXT).nullable() }, 'The minimum check policy of apps');

type Minimum = { minimum: string | null; updatedAt: string | null; updatedBy: string | null };
type Policy = import('../appStudio/goLive/policy.mts').Policy;
type PolicyModule = typeof import('../appStudio/goLive/policy.mts');
type ConfigPort = import('../appStudio/goLive/policy.mts').ConfigPort;
export type MinimumChange = { orgId: string; by: string; from: string | null; to: string | null; lowered: boolean };

export interface OrgAppGoLiveDeps {
    requireAuth?: RequestHandler;
    resolveUserOrgIds?: (req: Request) => Set<string> | null | Promise<Set<string> | null>;
    isOrgAdmin?: (req: Request, orgId: string) => boolean | Promise<boolean>;
    /** Where the minimum is kept (the config store by default). */
    config?: ConfigPort;
    /** Records a change of the minimum (the publication audit by default). */
    audit?: (change: MinimumChange) => Promise<void>;
}

/** A change of the minimum goes in the audit log with the old and new word; a lowering is flagged. */
async function auditMinimum(change: MinimumChange): Promise<void> {
    const audit = nodeRequire('../appStudio/publicationAudit') as { auditGoLive: (e: Record<string, unknown>) => Promise<void>; PUBLICATION_ACTIONS: Record<string, string> };
    await audit.auditGoLive({
        event: audit.PUBLICATION_ACTIONS.GOLIVE_POLICY_CHANGED,
        app: { organizationId: change.orgId },
        actorId: change.by,
        details: { scope: 'organisation', from: change.from, to: change.to, lowered: change.lowered },
    });
}

export function makeOrgAppGoLiveRouter(deps: OrgAppGoLiveDeps = {}): Router {
    const router = express.Router();
    const requireAuth = deps.requireAuth ?? (nodeRequire('../auth/permissions') as { requireAuth: RequestHandler }).requireAuth;
    const orgIdsOf = deps.resolveUserOrgIds
        ?? ((req: Request) => (nodeRequire('../auth') as { resolveUserOrgIds: (r: Request) => Promise<Set<string> | null> }).resolveUserOrgIds(req));
    const adminOf = deps.isOrgAdmin
        ?? ((req: Request, orgId: string) => (nodeRequire('../auth/permissions') as { isOrgAdminForOrg: (r: Request, o: string) => Promise<boolean> }).isOrgAdminForOrg(req, orgId));
    const policy = (): PolicyModule => nodeRequire('../appStudio/goLive/policy.mts') as PolicyModule;
    const config = (): ConfigPort => deps.config ?? (nodeRequire('../stores/configStore') as ConfigPort);
    const audit = deps.audit ?? auditMinimum;

    router.get('/:orgId', requireAuth, async (req: Request<{ orgId: string }>, res: Response) => {
        const orgIds = await orgIdsOf(req);
        if (orgIds !== null && !orgIds?.has(req.params.orgId)) throw forbidden('not_org_member', 'You are not a member of this organisation.');
        try {
            const stored = await config().getConfig(policy().orgKey(req.params.orgId)) as Partial<Minimum> | null;
            const minimum = await policy().readOrgMinimum(req.params.orgId, config());
            res.json({ minimum, updatedAt: stored?.updatedAt ?? null, updatedBy: stored?.updatedBy ?? null });
        } catch {
            throw unavailable('golive_policy_unavailable', 'The check policy could not be read. Try again in a moment.');
        }
    });

    router.put('/:orgId', requireAuth, validate({ body: MinimumBody }), async (req: Request<{ orgId: string }>, res: Response) => {
        const { orgId } = req.params;
        if (!(await adminOf(req, orgId))) throw forbidden('not_org_admin', 'Only an admin of this organisation sets the minimum check policy of apps.');
        const by = (req.session as { user?: { id?: string } } | undefined)?.user?.id ?? 'unknown';
        const saved = await policy().saveOrgMinimum(orgId, (req.body as { minimum: Policy | null }).minimum, by, config());
        if (saved.from !== saved.minimum) await audit({ orgId, by, from: saved.from, to: saved.minimum, lowered: saved.lowered });
        res.json({ minimum: saved.minimum, updatedAt: saved.updatedAt, updatedBy: saved.updatedBy });
    });

    return router;
}

export const orgAppGoLiveRouter: Router = makeOrgAppGoLiveRouter();
