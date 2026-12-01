/**
 * Image generation settings for the server and its organisations.
 *
 * GET/PUT /ai/config/image-generation lists and stores the server selection
 * by configured model id. The platform operator sees deployment names.
 *
 *   GET /ai/config/org-image-generation?orgId=   → { orgId, models, restricted, orgLimits }
 *   PUT /ai/config/org-image-generation           { orgId?, allowedModels: [key] } → the same
 *
 * `models` lists every configured image model by its short key and a plain
 * label (no deployment name), with `allowed` for the ones the organisation's
 * members may use; `restricted` is false when all are allowed (nothing picked).
 * `orgLimits` is the organisation's default image limit per member, so the
 * group and member editors can show the value a member falls back to.
 *
 * The caller is an admin of the named organisation (or of their own when none
 * is named), or a platform admin (modelTiers.js resolveOrgTierTarget).
 * Collaborators are parameters: a test passes fakes.
 */

import type { ImageProvider } from '../../../core/media/imageModels.mts';
import { createRequire } from 'node:module';
import type { Request, RequestHandler, Response, Router } from 'express';
import { MAX_ALLOWED_IMAGE_MODELS, imageModelsForServer, setServerAllowedIds } from '../../../core/media/imageAllowedModels.mts';

const nodeRequire = createRequire(import.meta.url);
const express = nodeRequire('express') as typeof import('express');
const { HttpError } = nodeRequire('../../../core/http/errors.js') as { HttpError: new (status: number, code: string, message: string) => Error };
const { validate } = nodeRequire('../../../core/http/validate.js') as { validate: (schemas: Record<string, unknown>) => RequestHandler };
const { z } = nodeRequire('../../../utils/zod') as { z: typeof import('zod').z };

type Choice = { key: string; id: string; provider: ImageProvider; label: string };
type Target = { orgId: string } | { status: number; error: string };

export interface ImageGenerationRouteDeps {
    requireAuth?: RequestHandler;
    imageModelsForServer?: typeof imageModelsForServer;
    setServerAllowedIds?: typeof setServerAllowedIds;
    resolveTarget?: (req: Request, requested: unknown) => Promise<Target>;
    imageModelsForOrg?: (orgId: string) => Promise<{ all: Choice[]; allowed: Choice[]; restricted: boolean }>;
    setAllowedIds?: (orgId: string, ids: readonly string[]) => Promise<string[]>;
    orgLimits?: (orgId: string) => Promise<unknown>;
}

const KEY_TEXT = 'allowedModels is a list of image model keys.';
const ImageGenerationBody = z.object({
    orgId: z.string().trim().min(1).max(200).optional(),
    allowedModels: z.array(z.string({ error: KEY_TEXT }).trim().min(1, KEY_TEXT).max(80, KEY_TEXT), { error: KEY_TEXT }).max(50, KEY_TEXT),
}).strict();
const ServerImageModelsBody = z.object({
    allowedModels: z.array(z.string().trim().min(1).max(134)).min(1).max(MAX_ALLOWED_IMAGE_MODELS),
}).strict();
const ImageGenerationQuery = z.object({ orgId: z.string().trim().min(1).max(200).optional() }).strict();

/**
 * The organisation named (`requested`), else the caller's own, for an admin of
 * THAT organisation (auth isOrgAdminForOrg: a platform admin, or the strict
 * org-admin check), as the organisation's custom tiers do (modelTiers.js).
 */
async function resolveOrgTarget(req: Request, requested: unknown): Promise<Target> {
    const sessionOrg = (req.session as unknown as { user?: { organizationId?: string | null } } | undefined)?.user?.organizationId || null;
    const orgId = (typeof requested === 'string' && requested) || sessionOrg;
    const refused = { status: 403, error: 'Org admin access required' };
    if (!orgId) return refused;
    const { isOrgAdminForOrg } = nodeRequire('../../../auth/permissions') as { isOrgAdminForOrg(req: Request, orgId: string): Promise<boolean> };
    return (await isOrgAdminForOrg(req, orgId)) ? { orgId } : refused;
}

function defaults(): Required<ImageGenerationRouteDeps> {
    const allowed = () => nodeRequire('../../../core/media/imageAllowedModels.mts') as {
        imageModelsForOrg: Required<ImageGenerationRouteDeps>['imageModelsForOrg'];
        setAllowedIds: Required<ImageGenerationRouteDeps>['setAllowedIds'];
    };
    return {
        requireAuth: (nodeRequire('../../../auth/permissions') as { requireAuth: RequestHandler }).requireAuth,
        imageModelsForServer,
        setServerAllowedIds,
        resolveTarget: resolveOrgTarget,
        imageModelsForOrg: (orgId) => allowed().imageModelsForOrg(orgId),
        setAllowedIds: (orgId, ids) => allowed().setAllowedIds(orgId, ids),
        orgLimits: async (orgId) => {
            const org = await (nodeRequire('../../../stores/userStore') as { getOrganization(id: string): Promise<{ imageLimits?: unknown } | null> }).getOrganization(orgId);
            return org?.imageLimits ?? null;
        },
    };
}

async function targetOrg(d: Required<ImageGenerationRouteDeps>, req: Request, requested: unknown): Promise<string> {
    const target = await d.resolveTarget(req, requested);
    if ('orgId' in target) return target.orgId;
    throw new HttpError(target.status, target.status === 400 ? 'no_organisation' : 'forbidden', target.error);
}

function modelList<T extends { id: string }>(all: T[], allowed: T[]) {
    const selected = new Set(allowed.map((m) => m.id));
    return all.map((m) => ({ ...m, allowed: selected.has(m.id) }));
}

async function orgAnswer(d: Required<ImageGenerationRouteDeps>, orgId: string) {
    const { all, allowed, restricted } = await d.imageModelsForOrg(orgId);
    return {
        orgId,
        models: modelList(all, allowed).map(({ key, label, provider, allowed }) => ({ key, label, provider, allowed })),
        restricted,
        orgLimits: await d.orgLimits(orgId),
    };
}

function mountServerImageModels(router: Router, deps: () => Required<ImageGenerationRouteDeps>, gate: RequestHandler) {
    router.get('/config/image-generation', gate, async (_req, res) => {
        const { all, allowed } = await deps().imageModelsForServer();
        res.json({ models: modelList(all, allowed) });
    });

    router.put('/config/image-generation', gate, validate({ body: ServerImageModelsBody }), async (req, res) => {
        const d = deps();
        const { allowedModels } = req.body as import('zod').infer<typeof ServerImageModelsBody>;
        const wanted = new Set(allowedModels);
        const { all } = await d.imageModelsForServer();
        const allowed = all.filter((m) => wanted.has(m.id));
        if (allowed.length !== wanted.size) throw new HttpError(400, 'image_model_unknown', 'Choose image models from the configured providers.');
        await d.setServerAllowedIds(allowed.length === all.length ? [] : allowed.map((m) => m.id));
        res.json({ models: modelList(all, allowed) });
    });
}

export function createImageGenerationRouter(overrides: ImageGenerationRouteDeps = {}): Router {
    const router = express.Router();
    let resolved: Required<ImageGenerationRouteDeps> | null = null;
    const deps = (): Required<ImageGenerationRouteDeps> => (resolved ??= { ...defaults(), ...overrides });
    // The tagged gate itself (not a wrapper), so the route contract can read it; the
    // org-admin check of the named organisation follows in targetOrg.
    const permissions = nodeRequire('../../../auth/permissions') as { requireAuth: RequestHandler; requireSuperAdmin: RequestHandler };
    const auth = overrides.requireAuth ?? permissions.requireAuth;

    router.get('/config/org-image-generation', auth, validate({ query: ImageGenerationQuery }), async (req: Request, res: Response) => {
        const d = deps();
        res.json(await orgAnswer(d, await targetOrg(d, req, (req.query as { orgId?: string }).orgId)));
    });

    router.put('/config/org-image-generation', auth, validate({ body: ImageGenerationBody }), async (req: Request, res: Response) => {
        const d = deps();
        const body = req.body as { orgId?: string; allowedModels: string[] };
        const orgId = await targetOrg(d, req, body.orgId);
        const { all } = await d.imageModelsForOrg(orgId);
        const wanted = new Set(body.allowedModels.map((k) => k.toLowerCase()));
        const unknown = [...wanted].filter((k) => !all.some((c) => c.key === k));
        if (unknown.length > 0) throw new HttpError(400, 'image_model_unknown', `Not an image model of this server: ${unknown.join(', ')}.`);
        if (all.length > 0 && wanted.size === 0) throw new HttpError(400, 'image_models_empty', 'Allow at least one image model.');
        await d.setAllowedIds(orgId, all.filter((c) => wanted.has(c.key)).map((c) => c.id));
        res.json(await orgAnswer(d, orgId));
    });

    mountServerImageModels(router, deps, permissions.requireSuperAdmin);
    return router;
}
