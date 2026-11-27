/**
 * The projects a person pinned to the sidebar (stores/projectSidebarPins.mts).
 *
 *   GET /sidebar-pins            signed in  { projectIds }   the caller's own pins, oldest first
 *   PUT /:id/sidebar-pin         viewer     { pinned }       pin or unpin this project for the caller
 *
 * A pin is the caller's own shortcut: nobody else reads or changes it, so the list needs no project role (it is
 * keyed on the session's user and names only ids the caller pinned while they had a role), and pinning needs only
 * a role on the project, which also keeps a project of another organisation at 404. The list is a one-segment path:
 * this router is mounted above the `/:id` family of routes/projects.js, or "sidebar-pins" would reach the role gate
 * as a project id.
 */

import { createRequire } from 'node:module';
import type { RequestHandler, Router } from 'express';
import type { ProjectSidebarPins } from '../../stores/projectSidebarPins.mts';

const nodeRequire = createRequire(import.meta.url);
const express = nodeRequire('express') as typeof import('express');
const { z } = nodeRequire('../../utils/zod.js') as typeof import('../../utils/zod.js');
const { validate } = nodeRequire('../../core/http/validate.js') as { validate: (schemas: Record<string, unknown>) => RequestHandler };
const { bodyOf } = nodeRequire('../../core/http/schemaParts.js') as { bodyOf: (shape: Record<string, unknown>, subject?: string) => unknown };
const { lazyProjectRoleGate } = nodeRequire('./roleGate.js') as { lazyProjectRoleGate: (minRole: string) => RequestHandler };
const { HttpError } = nodeRequire('../../core/http/errors.js') as typeof import('../../shared/httpErrors.js');
const { sessionUser } = nodeRequire('../../core/http/sessionUser.js') as { sessionUser: (req: unknown) => { id: string } };

const PIN_TEXT = 'pinned is true to pin this project to your sidebar, false to unpin it.';
const PinBody = bodyOf({ pinned: z.boolean({ error: PIN_TEXT }) }, 'Pinning a project to the sidebar');

type Deps = { store?: () => ProjectSidebarPins, requireProjectRole?: (minRole: string) => RequestHandler };

export function makeSidebarPinsRouter(deps: Deps = {}): Router {
    const router = express.Router({ mergeParams: true });
    const requireRole = deps.requireProjectRole || lazyProjectRoleGate;
    const store = deps.store || (() => (nodeRequire('../../stores/projectSidebarPins.mts') as { projectSidebarPins: () => ProjectSidebarPins }).projectSidebarPins());

    router.get('/sidebar-pins', async (req, res) => {
        res.json({ projectIds: await store().listForUser(sessionUser(req).id) });
    });

    router.put('/:id/sidebar-pin', requireRole('viewer'), validate({ body: PinBody }), async (req, res) => {
        const { id } = req.params as { id: string };
        const { pinned } = req.body as { pinned: boolean };
        if (!await store().setPinned(sessionUser(req).id, id, pinned)) {
            const { MAX_PINS } = nodeRequire('../../stores/projectSidebarPins.mts') as { MAX_PINS: number };
            throw new HttpError(409, 'pin_limit', `You can pin at most ${MAX_PINS} projects. Unpin one first.`);
        }
        res.json({ projectId: id, pinned });
    });

    return router;
}

export const sidebarPinsRouter: Router = makeSidebarPinsRouter();
