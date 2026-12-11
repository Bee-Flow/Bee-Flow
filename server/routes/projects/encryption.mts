/**
 * "Allow automations" for a project (usecases/encryption/scopeEscrow.mts).
 *
 *   GET /:id/encryption    viewer                         { allowAutomations, fixed, tier, keptOn, pending }
 *   PUT /:id/encryption    owner, or an organisation admin   { allowAutomations }  the same view back
 *
 * The organisation is the project's own. Everyone on the project may see whether background work can open it; only
 * whoever administers it may change that, as for its other settings.
 */

import { createRequire } from 'node:module';
import type { Request, RequestHandler, Router } from 'express';
import { escrowView, switchEscrow } from '../../usecases/encryption/scopeEscrow.mts';

const nodeRequire = createRequire(import.meta.url);
const express = nodeRequire('express') as typeof import('express');
const { z } = nodeRequire('../../utils/zod.js') as typeof import('../../utils/zod.js');
const { validate } = nodeRequire('../../core/http/validate.js') as { validate: (schemas: Record<string, unknown>) => RequestHandler };
const { bodyOf } = nodeRequire('../../core/http/schemaParts.js') as { bodyOf: (shape: Record<string, unknown>, subject?: string) => unknown };
const { lazyProjectRoleGate } = nodeRequire('./roleGate.js') as { lazyProjectRoleGate: (minRole: string) => RequestHandler };
const { HttpError } = nodeRequire('../../core/http/errors.js') as typeof import('../../shared/httpErrors.js');
const { sessionUser } = nodeRequire('../../core/http/sessionUser.js') as { sessionUser: (req: unknown) => { id: string } };

const EscrowBody = bodyOf({ allowAutomations: z.boolean({ error: 'allowAutomations is true to let automations open this project, false to stop them.' }) }, 'Allowing automations');

interface ProjectRow { id: string; ownerId: string; organizationId?: string | null }
type Deps = {
    requireProjectRole?: (minRole: string) => RequestHandler;
    getProject?: (id: string) => Promise<ProjectRow | null>;
    isOrgAdminForOrg?: (req: Request, orgId: string) => Promise<boolean>;
};

export function makeProjectEncryptionRouter(deps: Deps = {}): Router {
    const router = express.Router({ mergeParams: true });
    const requireRole = deps.requireProjectRole || lazyProjectRoleGate;
    const getProject = deps.getProject || ((id: string) => (nodeRequire('../../stores/projectStore.js') as { getProject: (id: string) => Promise<ProjectRow | null> }).getProject(id));
    const isOrgAdmin = deps.isOrgAdminForOrg || ((req: Request, orgId: string) => (nodeRequire('../../auth/admin/orgAdminGuards.js') as { isOrgAdminForOrg: (r: Request, o: string) => Promise<boolean> }).isOrgAdminForOrg(req, orgId));

    async function projectOf(req: Request): Promise<{ project: ProjectRow; orgId: string }> {
        const project = await getProject((req.params as { id: string }).id);
        if (!project) throw new HttpError(404, 'not_found', 'Project not found');
        const { projectOrgOf } = nodeRequire('../../projects/projectOrg.js') as { projectOrgOf: (p: ProjectRow) => Promise<string> };
        return { project, orgId: await projectOrgOf(project) };
    }

    router.get('/:id/encryption', requireRole('viewer'), async (req, res) => {
        const { project, orgId } = await projectOf(req);
        res.json(await escrowView({ type: 'p', id: project.id, orgId: orgId || null }));
    });

    router.put('/:id/encryption', requireRole('viewer'), validate({ body: EscrowBody }), async (req, res) => {
        const { project, orgId } = await projectOf(req);
        if (project.ownerId !== sessionUser(req).id && !(await isOrgAdmin(req, orgId))) {
            throw new HttpError(403, 'owner_only', 'Only the owner or an organisation admin can change this.');
        }
        const { allowAutomations } = req.body as { allowAutomations: boolean };
        res.json(await switchEscrow({ type: 'p', id: project.id, orgId: orgId || null }, allowAutomations, req.session as never));
    });

    return router;
}

export const projectEncryptionRouter: Router = makeProjectEncryptionRouter();
