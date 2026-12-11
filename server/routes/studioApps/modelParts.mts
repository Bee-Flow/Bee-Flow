/**
 * An app's data model object by object, and its history, for its owner and its builders
 * (usecases/studioApps/saveModelParts.mts):
 *
 *   GET  /:id/data-model/parts                          the model with the revision of every object, and the caller's role;
 *                                                        ?authors=publication adds who changed each object since the live publication
 *   PUT  /:id/data-model/parts                          save objects { saves: [{ part, baseRevision, content|null }] }, with
 *                                                        the answers to the check of the live app (goLiveAcks, removedNameReasons)
 *                                                        and onUnconvertible as on PUT /:id/schema; its refusal answers { code, goLive }
 *   GET  /:id/data-model/versions                       the saved versions, newest first
 *   GET  /:id/data-model/versions/:version              one version with its model
 *   POST /:id/data-model/versions/:version/restore      the owner puts it back (audited); { confirmDrops: true }
 *                                                        when it removes tables or fields made since
 *
 * A part is `model:table:<id>`, `model:recipe:<table id>`, `model:connector:<id>`, `model:measure:<id>`
 * or `model:access` (appStudio/dataModelParts.mts).
 * Everyone else gets the 404 of an unknown app.
 */

import { createRequire } from 'node:module';
import type { Request, RequestHandler, Response, Router } from 'express';
import type { ModelDeps } from '../../usecases/studioApps/saveModelParts.mts';
import type { PartSave } from '../../usecases/studioApps/saveParts.mts';
import type { PublishedChangesDeps } from '../../usecases/studioApps/publishedModelChanges.mts';

const nodeRequire = createRequire(import.meta.url);
const express = nodeRequire('express') as typeof import('express');
const { validate } = nodeRequire('../../core/http/validate') as { validate: (schemas: Record<string, unknown>) => RequestHandler };
type SchemaParts = {
    z: typeof import('zod').z;
    worded: (message: string) => import('zod').ZodString;
    bodyOf: (shape: Record<string, unknown>, subject?: string) => unknown;
    closedObject: (shape: Record<string, unknown>, subject?: string) => unknown;
    queryOf: (shape: Record<string, unknown>, subject?: string) => unknown;
};
const { z, worded, bodyOf, closedObject, queryOf } = nodeRequire('../../core/http/schemaParts') as SchemaParts;
const { HttpError } = nodeRequire('../../core/http/errors') as { HttpError: new (status: number, code: string, message: string) => Error };

type App = { id: string; userId: string; name?: string | null; organizationId?: string | null };
type Model = typeof import('../../usecases/studioApps/saveModelParts.mts');
type Published = typeof import('../../usecases/studioApps/publishedModelChanges.mts');

const ID_TEXT = 'id is the app id.';
const VERSION_TEXT = 'version is the number of a saved data model version.';
const PART_TEXT = 'part is model:table:<id>, model:recipe:<table id>, model:connector:<id>, model:measure:<id> or model:access.';
const AppParams = closedObject({ id: worded(ID_TEXT).min(1, ID_TEXT).max(200, ID_TEXT) }, 'An app address');
const VersionParams = closedObject({
    id: worded(ID_TEXT).min(1, ID_TEXT).max(200, ID_TEXT),
    version: worded(VERSION_TEXT).regex(/^[0-9]{1,9}$/, VERSION_TEXT),
}, 'A data model version address');
// What a person answers the check of the live app with, as on the whole-model save (PUT /:id/schema).
const { goLiveAcks, removedNameReasons } = nodeRequire('./schemas') as { goLiveAcks: unknown; removedNameReasons: unknown };
const UNCONVERTIBLE_TEXT = 'onUnconvertible is refuse (the default) or clear: what happens to stored values a changed field type cannot hold.';
const SaveBody = bodyOf({
    saves: z.array(z.object({
        part: worded(PART_TEXT).min(1, PART_TEXT).max(140, PART_TEXT),
        baseRevision: z.number({ error: 'baseRevision is the revision the object had when you loaded it (0 for a new one).' }).int().min(0),
        content: z.unknown(),
    }).strict(), { error: 'saves lists the objects to save.' }).min(1, 'saves names at least one object.').max(50, 'saves names at most 50 objects at a time.'),
    goLiveAcks,
    removedNameReasons,
    onUnconvertible: z.enum(['refuse', 'clear'], { error: UNCONVERTIBLE_TEXT }).optional(),
}, 'A save of data model objects');
const AUTHORS_TEXT = 'authors=publication adds, per object, who changed it since the live publication.';
const PartsQuery = queryOf({ authors: z.enum(['publication'], { error: AUTHORS_TEXT }).optional() }, 'Reading the data model objects');
const CONFIRM_TEXT = 'confirmDrops is true to put the version back although it removes tables or fields with their stored values.';
const RestoreBody = bodyOf({ confirmDrops: z.boolean({ error: CONFIRM_TEXT }).optional() }, 'Putting a data model version back');

export interface ModelRouteDeps {
    requireAuth?: RequestHandler;
    requireManageApps?: RequestHandler;
    gateOwnedApp?: RequestHandler;
    gateBuildableApp?: RequestHandler;
    modelDeps?: () => ModelDeps;
    publishedDeps?: () => PublishedChangesDeps;
    userOf?: (req: Request) => string;
}

export function makeModelPartsRouter(deps: ModelRouteDeps = {}): Router {
    const router = express.Router();
    const access = (): Record<string, RequestHandler> => nodeRequire('./access');
    const requireAuth: RequestHandler = deps.requireAuth || (nodeRequire('../../auth/permissions') as { requireAuth: RequestHandler }).requireAuth;
    const requireManageApps: RequestHandler = deps.requireManageApps || access().requireManageApps;
    const gateOwnedApp: RequestHandler = deps.gateOwnedApp || access().gateOwnedApp;
    const gateBuildableApp: RequestHandler = deps.gateBuildableApp || access().gateBuildableApp;
    const model = (): Model => nodeRequire('../../usecases/studioApps/saveModelParts.mts') as Model;
    const modelDeps = deps.modelDeps || ((): ModelDeps => (nodeRequire('../../usecases/studioApps/modelDeps.mts') as typeof import('../../usecases/studioApps/modelDeps.mts')).defaultModelDeps());
    const published = (): Published => nodeRequire('../../usecases/studioApps/publishedModelChanges.mts') as Published;
    const publishedDeps = deps.publishedDeps || ((): PublishedChangesDeps => published().defaultDeps());
    const userOf = deps.userOf || ((req: Request): string => (nodeRequire('../../core/http/sessionUser') as { sessionUser: (r: Request) => { id: string } }).sessionUser(req).id);

    router.get('/:id/data-model/parts', requireAuth, gateBuildableApp, validate({ params: AppParams, query: PartsQuery }), async (req: Request, res: Response) => {
        const app = res.locals.buildApp as App;
        const authors = req.query.authors === 'publication' ? await published().authorsSincePublication(publishedDeps(), app) : null;
        res.json({ ...await model().readModelParts(modelDeps(), app), role: res.locals.buildRole, ...(authors ? { authors } : {}) });
    });

    router.put('/:id/data-model/parts', requireAuth, gateBuildableApp, validate({ params: AppParams, body: SaveBody }), async (req: Request, res: Response) => {
        const body = req.body as { saves: PartSave[]; goLiveAcks?: string[]; removedNameReasons?: unknown[]; onUnconvertible?: 'refuse' | 'clear' };
        const saves = body.saves.map((s) => ({ part: s.part, baseRevision: s.baseRevision, content: s.content ?? null }));
        const answers = { acks: body.goLiveAcks ?? [], reasons: body.removedNameReasons ?? [], ...(body.onUnconvertible ? { onUnconvertible: body.onUnconvertible } : {}) };
        try {
            const out = await model().saveModelParts(modelDeps(), res.locals.buildApp as App, { role: res.locals.buildRole, userId: userOf(req), answers }, saves);
            res.status(out.status).json(out.body);
        } catch (err) {
            // The check of the live app refused the save: its lines go back whole, as on PUT /:id/schema.
            const e = (err ?? {}) as { status?: unknown; code?: unknown; message?: string; details?: unknown };
            if (typeof e.code !== 'string' || !e.code.startsWith('golive.') || typeof e.status !== 'number') throw err;
            res.status(e.status).json({ error: e.message, code: e.code, goLive: e.details ?? null });
        }
    });

    router.get('/:id/data-model/versions', requireAuth, gateBuildableApp, validate({ params: AppParams }), async (_req: Request, res: Response) => {
        res.json({ versions: await modelDeps().listVersions((res.locals.buildApp as App).id) });
    });

    router.get('/:id/data-model/versions/:version', requireAuth, gateBuildableApp, validate({ params: VersionParams }), async (req: Request, res: Response) => {
        const found = await modelDeps().getVersion((res.locals.buildApp as App).id, Number(req.params.version));
        if (!found) throw new HttpError(404, 'not_found', 'This app has no such data model version.');
        res.json({ version: found });
    });

    router.post('/:id/data-model/versions/:version/restore', requireAuth, requireManageApps, gateOwnedApp, validate({ params: VersionParams, body: RestoreBody }), async (req: Request, res: Response) => {
        const confirmDrops = (req.body as { confirmDrops?: boolean } | undefined)?.confirmDrops === true;
        const out = await model().restoreModelVersion(modelDeps(), res.locals.ownedApp as App, userOf(req), Number(req.params.version), { confirmDrops });
        res.status(out.status).json(out.body);
    });

    return router;
}
