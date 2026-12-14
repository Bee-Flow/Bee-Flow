/**
 * The administrator's switches of the fixed package of app code (appStudio/code/vendorPackage.mts),
 * mounted at /api/studio-code-admin (index.js). Instance wide, so only the administrator of the
 * installation (requireSuperAdmin) reads or changes them.
 *
 *   GET /vendors            200 { vendors: [{ name, major, offered, off: 'instance' | 'env' | null, problem }] }
 *   PUT /vendors            { name, off }   200 the same list. Turns one library of the fixed package off or on
 *                           for every organisation: a build that imports a library that is off fails with a
 *                           sentence that says so, and every app that pins a build must build again. There is
 *                           no library beyond the fixed package and a library that STUDIO_APP_CODE_VENDORS_OFF
 *                           turns off stays off here (409).
 */

import { createRequire } from 'node:module';
import type { NextFunction, Request, Response, Router } from 'express';
import { refreshVendorSettings, setVendorOff, vendorStatuses, VENDORS } from '../appStudio/code/vendorPackage.mts';

const nodeRequire = createRequire(import.meta.url);

type Handler = (req: Request, res: Response, next: NextFunction) => unknown;
const express = nodeRequire('express') as typeof import('express');
const { validate } = nodeRequire('../core/http/validate.js') as { validate: (schemas: Record<string, unknown>) => Handler };
const { z, worded } = nodeRequire('../core/http/schemaParts.js') as { z: typeof import('zod').z; worded: (text: string) => import('zod').ZodString };
const { HttpError } = nodeRequire('../core/http/errors.js') as { HttpError: new (status: number, code: string, message: string) => Error };

const NAME_TEXT = `name is a library of the fixed package: ${VENDORS.map((v) => v.name).join(', ')}.`;
const NoQuery = z.preprocess((v) => (v === undefined || v === null ? {} : v), z.object({}).strict());
const SetBody = z.object({
    name: worded(NAME_TEXT).refine((n) => VENDORS.some((v) => v.name === n), NAME_TEXT),
    off: z.boolean({ error: () => 'off is true to turn the library off, false to turn it on.' }),
}).strict();

export interface VendorAdminDeps { requireAuth?: Handler; requireSuperAdmin?: Handler }

export function makeVendorAdminRouter(deps: VendorAdminDeps = {}): Router {
    const permissions = (): { requireAuth: Handler; requireSuperAdmin: Handler } => nodeRequire('../auth/permissions.js');
    const requireAuth = deps.requireAuth || permissions().requireAuth;
    const requireSuperAdmin = deps.requireSuperAdmin || permissions().requireSuperAdmin;
    const router = express.Router();

    router.get('/vendors', requireAuth, requireSuperAdmin, validate({ query: NoQuery }), async (_req: Request, res: Response) => {
        await refreshVendorSettings(true);
        res.set('Cache-Control', 'no-store');
        res.json({ vendors: vendorStatuses() });
    });

    router.put('/vendors', requireAuth, requireSuperAdmin, validate({ query: NoQuery, body: SetBody }), async (req: Request, res: Response) => {
        const { name, off } = req.body as { name: string; off: boolean };
        await refreshVendorSettings(true);
        const status = vendorStatuses().find((v) => v.name === name);
        if (status?.off === 'env' && !off) throw new HttpError(409, 'vendor_off_by_env', `${name} is turned off by STUDIO_APP_CODE_VENDORS_OFF on the server; remove it there to offer it again.`);
        await setVendorOff(name, off);
        const actorId = (req.session as unknown as { user?: { id?: string } } | undefined)?.user?.id ?? null;
        await (nodeRequire('../appStudio/publicationAudit.js') as { auditVendor: (e: { actorId: string | null; name: string; off: boolean }) => Promise<void> }).auditVendor({ actorId, name, off });
        res.set('Cache-Control', 'no-store');
        res.json({ vendors: vendorStatuses() });
    });

    return router;
}
