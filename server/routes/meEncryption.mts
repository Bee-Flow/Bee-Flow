/**
 * "Allow automations" for a person's own data (usecases/encryption/scopeEscrow.mts): whether the server may open the
 * key of their personal datatables, files and runs for their own automations when they are not signed in.
 *
 *   GET /api/me/encryption/automations   signed in   { allowAutomations, fixed, tier, keptOn, pending }
 *   PUT /api/me/encryption/automations   signed in   { allowAutomations }  the same view back
 *
 * Only the person themselves: the scope is keyed on the session's user, so nobody reaches another's.
 */

import { createRequire } from 'node:module';
import type { RequestHandler, Router } from 'express';
import { escrowView, switchEscrow } from '../usecases/encryption/scopeEscrow.mts';

const nodeRequire = createRequire(import.meta.url);
const express = nodeRequire('express') as typeof import('express');
const { z } = nodeRequire('../utils/zod.js') as typeof import('../utils/zod.js');
const { validate } = nodeRequire('../core/http/validate.js') as { validate: (schemas: Record<string, unknown>) => RequestHandler };
const { bodyOf } = nodeRequire('../core/http/schemaParts.js') as { bodyOf: (shape: Record<string, unknown>, subject?: string) => unknown };
const { requireAuth } = nodeRequire('../auth/permissions.js') as { requireAuth: RequestHandler };
const { sessionUser } = nodeRequire('../core/http/sessionUser.js') as { sessionUser: (req: unknown) => { id: string } };

const EscrowBody = bodyOf({ allowAutomations: z.boolean({ error: 'allowAutomations is true to let your automations open your data, false to stop them.' }) }, 'Allowing automations');

async function ownScope(req: unknown): Promise<{ type: 'ud'; id: string; orgId: string | null }> {
    const id = sessionUser(req).id;
    const { effectiveOrgId } = nodeRequire('../stores/agent/messageCrypto.js') as { effectiveOrgId: (u: string) => Promise<string | null> };
    return { type: 'ud', id, orgId: await effectiveOrgId(id) };
}

export function makeMeEncryptionRouter(): Router {
    const router = express.Router();
    router.get('/automations', requireAuth, async (req, res) => {
        res.json(await escrowView(await ownScope(req)));
    });
    router.put('/automations', requireAuth, validate({ body: EscrowBody }), async (req, res) => {
        const { allowAutomations } = req.body as { allowAutomations: boolean };
        res.json(await switchEscrow(await ownScope(req), allowAutomations, req.session as never));
    });
    return router;
}
