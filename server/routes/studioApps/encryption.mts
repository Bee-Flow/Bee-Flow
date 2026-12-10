/**
 * "Allow automations" for a Studio app (usecases/encryption/scopeEscrow.mts): whether the app's actions, triggers,
 * mailbox hooks and scheduled runs may open its key when no member is signed in.
 *
 *   GET /:id/encryption    the app's owner   { allowAutomations, fixed, tier, keptOn, pending }
 *   PUT /:id/encryption    the app's owner   { allowAutomations }  the same view back
 *
 * Owner only, like the app's triggers: every other caller gets the 404 of an unknown app.
 */

import { createRequire } from 'node:module';
import type { RequestHandler, Router } from 'express';
import { escrowView, switchEscrow } from '../../usecases/encryption/scopeEscrow.mts';

const nodeRequire = createRequire(import.meta.url);
const express = nodeRequire('express') as typeof import('express');
const { z } = nodeRequire('../../utils/zod.js') as typeof import('../../utils/zod.js');
const { validate } = nodeRequire('../../core/http/validate.js') as { validate: (schemas: Record<string, unknown>) => RequestHandler };
const { bodyOf } = nodeRequire('../../core/http/schemaParts.js') as { bodyOf: (shape: Record<string, unknown>, subject?: string) => unknown };
const { requireAuth } = nodeRequire('../../auth/permissions.js') as { requireAuth: RequestHandler };
const { gateOwnedApp } = nodeRequire('./access.js') as { gateOwnedApp: RequestHandler };
const { HttpError } = nodeRequire('../../core/http/errors.js') as typeof import('../../shared/httpErrors.js');
const { sessionUser } = nodeRequire('../../core/http/sessionUser.js') as { sessionUser: (req: unknown) => { id: string } };

const EscrowBody = bodyOf({ allowAutomations: z.boolean({ error: 'allowAutomations is true to let automations open this app, false to stop them.' }) }, 'Allowing automations');

interface OwnedApp { id: string; userId: string; organizationId?: string | null }

// Declared as `const router = express.Router()` so the route sweep (testUtils/routeSurfaceSweep.js) reads its routes.
const router = express.Router();
export const studioAppEncryptionRouter: Router = router;

/** The app the gate loaded, refused unless the caller is its owner (a co-editor manages content, not keys). */
function ownedApp(req: unknown, locals: Record<string, unknown>): OwnedApp {
    const app = locals.ownedApp as OwnedApp;
    if (app.userId !== sessionUser(req).id) throw new HttpError(404, 'not_found', 'App not found');
    return app;
}

router.get('/:id/encryption', requireAuth, gateOwnedApp, async (req, res) => {
    const app = ownedApp(req, res.locals);
    res.json(await escrowView({ type: 'a', id: app.id, orgId: app.organizationId ?? null }));
});

router.put('/:id/encryption', requireAuth, gateOwnedApp, validate({ body: EscrowBody }), async (req, res) => {
    const app = ownedApp(req, res.locals);
    const { allowAutomations } = req.body as { allowAutomations: boolean };
    res.json(await switchEscrow({ type: 'a', id: app.id, orgId: app.organizationId ?? null }, allowAutomations, req.session as never));
});

