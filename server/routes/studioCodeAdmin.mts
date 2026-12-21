/** Installation-wide reviews for a fixed catalogue. No app, source, path or registry input. */
import { createRequire } from 'node:module';
import type { NextFunction, Request, Response, Router } from 'express';
import { refreshVendorSettings, VENDORS } from '../appStudio/code/vendorPackage.mts';
import { codeBuildBudget } from '../appStudio/code/buildBudget.mts';
import { reviewStatuses, setVendorOff, testVendor, VendorConflict, type Approval } from '../appStudio/code/vendorReview.mts';

const nodeRequire = createRequire(import.meta.url);

type Handler = (req: Request, res: Response, next: NextFunction) => unknown;
const express = nodeRequire('express') as typeof import('express');
const { validate } = nodeRequire('../core/http/validate.js') as { validate: (schemas: Record<string, unknown>) => Handler };
const { z, worded } = nodeRequire('../core/http/schemaParts.js') as { z: typeof import('zod').z; worded: (text: string) => import('zod').ZodString };
const { HttpError } = nodeRequire('../core/http/errors.js') as { HttpError: new (status: number, code: string, message: string) => Error };

const NAME_TEXT = `name is a library of the fixed package: ${VENDORS.map((v) => v.name).join(', ')}.`;
const NoQuery = z.preprocess((v) => (v === undefined || v === null ? {} : v), z.object({}).strict());
const packageName = worded(NAME_TEXT).refine(n => VENDORS.some(v => v.name === n), NAME_TEXT);
const revision = z.string().length(71).startsWith('sha256:');
const TestBody = z.object({ name: packageName, revision }).strict();
const SetBody = z.object({
    name: packageName, off: z.boolean({ error: () => 'off is true to revoke a package and false to approve it.' }),
    revision: revision.optional(), checkId: z.uuid().optional(),
}).strict();

export interface VendorAdminDeps { requireAuth?: Handler; requireSuperAdmin?: Handler }

function list(res: Response) {
    res.set('Cache-Control', 'no-store');
    res.json({ vendors: reviewStatuses() });
}

async function change(req: Request, res: Response, trial: boolean) {
    const input = req.body as Approval;
    await refreshVendorSettings(true, true);
    try {
        if (trial) await testVendor(input.name, input.revision ?? '');
        else await setVendorOff(input);
    } catch (e) {
        if (e instanceof VendorConflict) throw new HttpError(409, e.code, e.message);
        throw e;
    }
    const actorId = (req.session as unknown as { user?: { id?: string } } | undefined)?.user?.id ?? null;
    await logDecision(actorId, input, trial);
    list(res);
}

async function logDecision(actorId: string | null, input: Approval, trial: boolean) {
    const status = reviewStatuses().find(v => v.name === input.name);
    if (!status) return;
    const audit = nodeRequire('../appStudio/publicationAudit.js') as typeof import('../appStudio/publicationAudit.js');
    await audit.auditVendor({
        actorId, name: input.name, off: !status.offered,
        action: trial ? 'test' : input.off ? 'revoke' : 'approve',
        revision: status.release?.revision, version: status.release?.version,
        checkId: status.check?.id, passed: status.check?.ok,
    });
}

export function makeVendorAdminRouter(deps: VendorAdminDeps = {}): Router {
    const permissions = (): { requireAuth: Handler; requireSuperAdmin: Handler } => nodeRequire('../auth/permissions.js');
    const requireAuth = deps.requireAuth || permissions().requireAuth;
    const requireSuperAdmin = deps.requireSuperAdmin || permissions().requireSuperAdmin;
    const router = express.Router();
    router.get('/vendors', requireAuth, requireSuperAdmin, validate({ query: NoQuery }), async (_req: Request, res: Response) => {
        await refreshVendorSettings(true, true);
        list(res);
    });
    router.post('/vendors/test', requireAuth, requireSuperAdmin, codeBuildBudget, validate({ query: NoQuery, body: TestBody }),
        (req: Request, res: Response) => change(req, res, true));
    router.put('/vendors', requireAuth, requireSuperAdmin, validate({ query: NoQuery, body: SetBody }),
        (req: Request, res: Response) => change(req, res, false));
    return router;
}
