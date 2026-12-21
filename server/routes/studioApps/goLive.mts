/**
 * The check before publication, for the Check tab of the publish dialog (appStudio/goLive/).
 *
 *   GET  /:id/golive            the verdict as it stands: what changes, the access lines, dropped
 *                               names, the tests and their round, the policy; nothing started
 *   POST /:id/golive/run        run the full round now (every test of the app), unless one runs
 *   PUT  /:id/golive/policy     the app's own policy: off | warn | block | null (the default). A
 *                               person only (the AI has no route to it); a lowering is audited
 *   POST /:id/golive/approval   under `block`: ask the app builders for a second acknowledgement
 *                               of these keys
 *   GET  /:id/golive/waiting    the publication that waits for its check (or how it ended, as a
 *                               sentence) and how far the round is: the editor follows it, also
 *                               with the publish dialog closed
 *
 * Owner only, like publishing: whoever else may read the app gets the 404 of an unknown app.
 */

import { createRequire } from 'node:module';
import type { Request, RequestHandler, Response, Router } from 'express';
import type { GateApp, PublishInput } from '../../appStudio/goLive/gate.mts';
import { MAX_APPROVAL_LINES } from '../../appStudio/goLive/secondPerson.mts';

const nodeRequire = createRequire(import.meta.url);
const express = nodeRequire('express') as typeof import('express');
const { validate } = nodeRequire('../../core/http/validate') as { validate: (schemas: Record<string, unknown>) => RequestHandler };
const { publicationAudience } = nodeRequire('../../appStudio/appAudience') as typeof import('../../appStudio/appAudience.js');
const { z, worded, bodyOf, queryOf, closedObject, choice, idList } = nodeRequire('../../core/http/schemaParts') as {
    z: typeof import('zod').z;
    worded: (message: string) => import('zod').ZodString;
    bodyOf: (shape: Record<string, unknown>, subject?: string) => unknown;
    queryOf: (shape: Record<string, unknown>, subject?: string) => unknown;
    closedObject: (shape: Record<string, unknown>, subject?: string) => unknown;
    choice: (values: string[], message: string) => import('zod').ZodType & { nullable(): import('zod').ZodType };
    idList: (message: string, max?: number) => import('zod').ZodType;
};
const { HttpError } = nodeRequire('../../core/http/errors') as { HttpError: new (status: number, code: string, message: string) => Error };

type Obj = Record<string, unknown>;
type Gate = typeof import('../../appStudio/goLive/gate.mts');
type Progress = (appId: string) => Promise<import('../../appStudio/goLive/report.mts').RoundProgress | null>;
type ModelGate = Pick<typeof import('../../appStudio/goLive/modelGate.mts'), 'askForModelSecondPerson'>;
type App = GateApp & { definition?: unknown };

const ID_TEXT = 'id is the app id.';
const AppParams = closedObject({ id: worded(ID_TEXT).min(1, ID_TEXT).max(200, ID_TEXT) }, 'An app address');
const PolicyBody = bodyOf({ policy: choice(['off', 'warn', 'block'], 'policy is off, warn or block, or null for the default.').nullable() }, 'The check policy of an app');
const MODEL_TEXT = 'model is the data model you are about to save, when the request is about that save.';
const VERSION_TEXT = 'versionId is the id of an older publication of the app to make live again.';
const SharedGroups = z.array(z.string().min(1).max(200)).optional();
const PreviewQuery = queryOf({ sharedGroups: z.string().describe('JSON list of group ids, [] for the whole organisation.').optional() }, 'The audience to check');
const RunBody = bodyOf({ sharedGroups: SharedGroups }, 'Running the full check of an app');
const ApprovalBody = bodyOf({
    keys: idList('keys lists the lines a second person acknowledges.', MAX_APPROVAL_LINES),
    sharedGroups: SharedGroups,
    fingerprint: z.string().length(64).optional(),
    model: z.record(z.string(), z.unknown(), { error: MODEL_TEXT }).optional(),
    versionId: z.string({ error: VERSION_TEXT }).min(1, VERSION_TEXT).max(120, VERSION_TEXT).optional(),
}, 'A request for a second person');

/** A second person asked about making an older publication of the app live again (appStudio/goLive/gate.mts). */
async function askAboutRollback(gateMod: typeof import('../../appStudio/goLive/rollbackGate.mts'), model: unknown, app: App, ask: { versionId: string; actorId: string; keys: string[] }) {
    const { versionId, actorId, keys } = ask;
    const reports = (nodeRequire('../../stores/studioApp/goLiveReports.mts') as typeof import('../../stores/studioApp/goLiveReports.mts')).goLiveReportStore();
    const snap = await reports.publicationById(app.id, versionId);
    if (!snap) throw new HttpError(404, 'version_not_found', 'This publication is not in the history of the app.');
    return gateMod.askForRollbackSecondPerson({
        app, actorId, snapshotId: snap.id, liveDef: app.publishedDefinition ?? null, liveModel: model, def: snap.definition ?? {}, model,
    }, keys);
}

export interface GoLiveRouteDeps {
    requireAuth?: RequestHandler;
    requireManageApps?: RequestHandler;
    gateOwnedApp?: RequestHandler;
    gate?: () => Gate;
    modelGate?: () => ModelGate;
    /** How far the newest check of the app is (appStudio/goLive/report.mts roundProgress). */
    progress?: Progress;
    loadModel?: (app: App) => Promise<unknown>;
    getApp?: (id: string) => Promise<App | null>;
    canWrite?: (app: App, userId: string) => boolean;
    userOf?: (req: Request) => string;
    audience?: Parameters<typeof publicationAudience>[2];
}

/** Preserve the distinction between an omitted audience and an explicit organisation-wide one. */
function queryGroups(value: unknown): string[] | undefined {
    if (value === undefined) return undefined;
    try {
        return SharedGroups.parse(JSON.parse(String(value)));
    } catch {
        throw new HttpError(400, 'invalid_groups', 'sharedGroups must be a JSON list of group ids.');
    }
}

/** Re-resolve the organisation and groups exactly as publishing does. A builder can read the stored
 * check, but only the owner may propose an audience or see whether they have an organisation. */
async function publicationInput(app: App, actorId: string, sharedGroups: string[] | undefined, deps: GoLiveRouteDeps): Promise<PublishInput> {
    const input = { app, actorId, def: canonical(app.definition) };
    if (actorId !== app.userId) {
        if (sharedGroups !== undefined) throw new HttpError(403, 'owner_only', 'Only the owner can select the audience.');
        return input;
    }
    const audience = await publicationAudience(app, { sharedGroups }, deps.audience);
    if ('refusal' in audience) throw new HttpError(audience.refusal.status, 'invalid_audience', String(audience.refusal.body.error));
    return { ...input, organizationId: audience.effectiveOrg, sharedGroups: audience.groups };
}

function canonical(def: unknown): unknown {
    const { canonicalizeAppDefinition } = nodeRequire('../../appStudio/canonicalize') as { canonicalizeAppDefinition: (d: unknown) => { def: unknown } };
    return canonicalizeAppDefinition(def).def;
}

/** The model as the save stores it (index references by field id), so its hash names the same save. */
function canonicalModel(model: Obj): unknown {
    const { canonicalizeIndexRefs } = nodeRequire('../../appStudio/dataModel') as { canonicalizeIndexRefs: (m: unknown) => { model: unknown } };
    return canonicalizeIndexRefs(model).model;
}

async function storedModel(app: App): Promise<unknown> {
    const store = nodeRequire('../../stores/studioAppDataStore') as { getDataModel(appId: string, ownerId: string): Promise<{ model?: unknown } | null> };
    return (await store.getDataModel(app.id, app.userId))?.model ?? {};
}

export function makeGoLiveRouter(deps: GoLiveRouteDeps = {}): Router {
    const router = express.Router();
    // Named as the gates themselves, so the access sweep and the route contract read them on each route.
    const requireAuth: RequestHandler = deps.requireAuth || (nodeRequire('../../auth/permissions') as { requireAuth: RequestHandler }).requireAuth;
    const access = (): { requireManageApps: RequestHandler; gateOwnedApp: RequestHandler } => nodeRequire('./access');
    const requireManageApps: RequestHandler = deps.requireManageApps || access().requireManageApps;
    const gateOwnedApp: RequestHandler = deps.gateOwnedApp || access().gateOwnedApp;
    const gate = deps.gate || ((): Gate => nodeRequire('../../appStudio/goLive/gate.mts') as Gate);
    const modelGate = deps.modelGate || ((): ModelGate => nodeRequire('../../appStudio/goLive/modelGate.mts') as ModelGate);
    const loadModel = deps.loadModel || storedModel;
    const progress: Progress = deps.progress || ((appId) => (nodeRequire('../../appStudio/goLive/report.mts') as typeof import('../../appStudio/goLive/report.mts')).roundProgress(appId));
    const store = (): { getStudioApp(id: string): Promise<App | null>; canWriteStudioApp(app: App, userId: string): boolean } => nodeRequire('../../stores/studioAppStore');
    const getApp = deps.getApp || ((id: string) => store().getStudioApp(id));
    const canWrite = deps.canWrite || ((app: App, userId: string) => store().canWriteStudioApp(app, userId));
    const userOf = deps.userOf || ((req: Request): string => (nodeRequire('../../core/http/sessionUser') as { sessionUser: (r: Request) => { id: string } }).sessionUser(req).id);

    /**
     * The app when the caller owns it, or (for a read) builds it: gateOwnedApp marks a builder it let
     * through. Anyone else gets the 404 of an unknown app.
     */
    async function ownedApp(req: Request, res?: Response): Promise<App> {
        const app = await getApp(String(req.params.id));
        const builds = res?.locals.buildRole === 'builder' && (res.locals.ownedApp as { id?: unknown } | undefined)?.id === app?.id;
        if (!app || (!builds && (!canWrite(app, userOf(req)) || app.userId !== userOf(req)))) throw new HttpError(404, 'not_found', 'App not found');
        return app;
    }

    router.get('/:id/golive', requireAuth, requireManageApps, gateOwnedApp, validate({ params: AppParams, query: PreviewQuery }), async (req: Request, res: Response) => {
        const app = await ownedApp(req, res);
        const actorId = userOf(req);
        const input = await publicationInput(app, actorId, queryGroups(req.query.sharedGroups), deps);
        const hint = actorId === app.userId ? { hasPublishingOrganization: !!input.organizationId } : {};
        res.set('Cache-Control', 'no-store').json({ ...await gate().previewGoLive(input), ...hint });
    });

    router.get('/:id/golive/waiting', requireAuth, requireManageApps, gateOwnedApp, validate({ params: AppParams }), async (req: Request, res: Response) => {
        const app = await ownedApp(req);
        // Read from the database: any server process answers the same (appStudio/goLive/waitingPublication.mts).
        res.json({ waiting: await gate().waitingPublication(app.id), round: await progress(app.id) });
    });

    router.post('/:id/golive/run', requireAuth, requireManageApps, gateOwnedApp, validate({ params: AppParams, body: RunBody }), async (req: Request, res: Response) => {
        const app = await ownedApp(req);
        const input = await publicationInput(app, userOf(req), (req.body as { sharedGroups?: string[] }).sharedGroups, deps);
        const out = await gate().requestFullRound(input);
        res.status(out.started ? 202 : 200).json({ ok: true, ...out });
    });

    router.put('/:id/golive/policy', requireAuth, requireManageApps, gateOwnedApp, validate({ params: AppParams, body: PolicyBody }), async (req: Request, res: Response) => {
        const app = await ownedApp(req);
        res.json(await gate().setAppPolicy(app, (req.body as Obj).policy as string | null, userOf(req)));
    });

    router.post('/:id/golive/approval', requireAuth, requireManageApps, gateOwnedApp, validate({ params: AppParams, body: ApprovalBody }), async (req: Request, res: Response) => {
        const app = await ownedApp(req);
        const { keys, model, versionId, sharedGroups, fingerprint } = req.body as { keys: string[]; model?: Obj; versionId?: string; sharedGroups?: string[]; fingerprint?: string };
        if ((model && versionId) || ((model || versionId) && (sharedGroups || fingerprint))) {
            throw new HttpError(400, 'invalid_subject', 'Select one publication, data model save or rollback to acknowledge.');
        }
        // About a data model save (the model the editor is about to save), about making an older
        // publication live again, else about the publication of the draft.
        const out = model
            ? await modelGate().askForModelSecondPerson({ app, actorId: userOf(req), currentModel: await loadModel(app), nextModel: canonicalModel(model), keys })
            : versionId
                ? await askAboutRollback(nodeRequire('../../appStudio/goLive/rollbackGate.mts') as typeof import('../../appStudio/goLive/rollbackGate.mts'), await loadModel(app), app, { versionId, actorId: userOf(req), keys })
                : await gate().askForSecondPerson({ ...await publicationInput(app, userOf(req), sharedGroups, deps), expectedFingerprint: fingerprint }, keys);
        if (out.ok !== true) throw new HttpError(out.status, out.code, out.error);
        res.status(201).json(out);
    });

    return router;
}
