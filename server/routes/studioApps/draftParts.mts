/**
 * The draft of an app part by part, for its owner and its builders (usecases/studioApps/saveParts.mts):
 *
 *   GET  /:id/draft                                  the draft with the revision of every part, and the caller's role
 *   PUT  /:id/draft                                  save parts { saves: [{ part, baseRevision, content|null }] }
 *   GET  /:id/draft/step-diff?versionId=             the steps changed since a saved version, by stable step id
 *   GET  /:id/pending-changes                        the changes that wait for the owner (?status)
 *   POST /:id/pending-changes/:changeId/confirm      the owner applies one, with the answers to the check of the
 *                                                    live app it asks for (goLiveAcks, removedNameReasons,
 *                                                    onUnconvertible); its refusal answers { code, goLive }
 *   POST /:id/pending-changes/:changeId/reject       the owner turns one down { reason }; the builder is told
 *
 * Once nothing of the app waits any more, the owner's notices that said a change waits go from their list.
 *
 * A part is `app`, `order`, `screen:<id>` or `action:<id>` (appStudio/definitionParts.mts). A save of
 * two different parts by two people both go through; a part changed since the caller loaded it is a
 * 409 with the part as it is now. Everyone else gets the 404 of an unknown app.
 */

import { createRequire } from 'node:module';
import type { Request, RequestHandler, Response, Router } from 'express';
import type { PartDeps, PartSave } from '../../usecases/studioApps/saveParts.mts';
import type { PendingChange } from '../../stores/studioApp/pendingChanges.mts';

const nodeRequire = createRequire(import.meta.url);
const express = nodeRequire('express') as typeof import('express');
const { validate } = nodeRequire('../../core/http/validate') as { validate: (schemas: Record<string, unknown>) => RequestHandler };
type SchemaParts = {
    z: typeof import('zod').z;
    worded: (message: string) => import('zod').ZodString;
    bodyOf: (shape: Record<string, unknown>, subject?: string) => unknown;
    queryOf: (shape: Record<string, unknown>, subject?: string) => unknown;
    closedObject: (shape: Record<string, unknown>, subject?: string) => unknown;
    choice: (values: string[], message: string) => import('zod').ZodType;
};
const { z, worded, bodyOf, queryOf, closedObject, choice } = nodeRequire('../../core/http/schemaParts') as SchemaParts;
const { HttpError } = nodeRequire('../../core/http/errors') as { HttpError: new (status: number, code: string, message: string, details?: Record<string, unknown>) => Error };

type Obj = Record<string, unknown>;
type App = { id: string; userId: string; name?: string | null; organizationId?: string | null };
type Parts = typeof import('../../usecases/studioApps/saveParts.mts');
/** A pending change of another kind than a definition part (the data model's), applied by its own module. */
export type ConfirmOther = (app: App, ownerId: string, change: PendingChange, answers: ConfirmAnswers) => Promise<{ status: number; body: Obj }>;
/** The owner's answers to the check of the live app with a confirm (as on PUT /:id/data-model/parts). */
export type ConfirmAnswers = { acks?: string[]; reasons?: unknown[]; onUnconvertible?: 'refuse' | 'clear' };
/** Tell the builder what the owner decided (appStudio/buildNotices.mts). */
export type DecidedNotice = (app: App, builderId: string | null, verdict: 'confirmed' | 'rejected', reason: string) => Promise<void>;
/** Nothing of the app waits any more: the owner's "a change waits" notices go (appStudio/buildNotices.mts). */
export type SettledNotice = (app: App) => Promise<void>;

const ID_TEXT = 'id is the app id.';
const CHANGE_TEXT = 'changeId is the id of a change that waits for the owner.';
const PART_TEXT = 'part is app, order, screen:<id> or action:<id>.';
const AppParams = closedObject({ id: worded(ID_TEXT).min(1, ID_TEXT).max(200, ID_TEXT) }, 'An app address');
const ChangeParams = closedObject({
    id: worded(ID_TEXT).min(1, ID_TEXT).max(200, ID_TEXT),
    changeId: worded(CHANGE_TEXT).min(1, CHANGE_TEXT).max(80, CHANGE_TEXT),
}, 'A pending change address');
const SaveBody = bodyOf({
    saves: z.array(z.object({
        part: worded(PART_TEXT).min(1, PART_TEXT).max(140, PART_TEXT),
        baseRevision: z.number({ error: 'baseRevision is the revision the part had when you loaded it (0 for a new part).' }).int().min(0),
        content: z.unknown(),
    }).strict(), { error: 'saves lists the parts to save.' }).min(1, 'saves names at least one part.').max(100, 'saves names at most 100 parts at a time.'),
}, 'A save of app parts');
const VERSION_TEXT = 'versionId is the id of a saved version of the app.';
const DiffQuery = queryOf({ versionId: worded(VERSION_TEXT).min(1, VERSION_TEXT).max(120, VERSION_TEXT) }, 'A step diff');
// What the owner answers the check of the live app with, as on the data model save (./schemas).
const { goLiveAcks, removedNameReasons } = nodeRequire('./schemas') as { goLiveAcks: unknown; removedNameReasons: unknown };
const UNCONVERTIBLE_TEXT = 'onUnconvertible is refuse (the default) or clear: what happens to stored values a changed field type cannot hold.';
const SEEN_TEXT = 'seen is the updatedAt of the change as you were shown it.';
const seen = z.string({ error: SEEN_TEXT }).min(1, SEEN_TEXT).max(40, SEEN_TEXT);
const ConfirmBody = bodyOf({
    goLiveAcks, removedNameReasons, seen,
    onUnconvertible: z.enum(['refuse', 'clear'], { error: UNCONVERTIBLE_TEXT }).optional(),
}, 'Confirming a change that waits for the owner');
const REASON_TEXT = 'reason is why the owner turns the change down, in at most 500 characters.';
const RejectBody = bodyOf({ reason: z.string({ error: REASON_TEXT }).max(500, REASON_TEXT).optional(), seen }, 'Turning down a change that waits for the owner');
const ListQuery = queryOf({ status: choice(['pending', 'confirmed', 'rejected', 'all'], 'status is pending, confirmed, rejected or all.').optional() }, 'A list of changes');

/** The change moved since the owner was shown it (the builder added to it): 409, said by key. */
function movedError(): Error {
    return new HttpError(409, 'change_moved', 'The builder added to this change since you opened it. Look at it again before you decide.', { msg: { key: 'studio_builders.change_moved' } });
}

/**
 * Each change with the part as it is stored now (`current`, null for a part not stored yet), so the
 * card shows what the change does to it before the owner decides.
 */
async function withStoredParts(app: App & { definition?: unknown }, changes: PendingChange[]): Promise<Array<PendingChange & { current: unknown }>> {
    const definition = changes.some((c) => c.target === 'definition')
        ? (nodeRequire('../../appStudio/definitionParts.mts') as typeof import('../../appStudio/definitionParts.mts')).splitDefinition(app.definition)
        : new Map<string, unknown>();
    let model = new Map<string, unknown>();
    if (changes.some((c) => c.target === 'data_model')) {
        const store = nodeRequire('../../stores/studioAppDataStore') as { getDataModel(a: string, o: string): Promise<{ model?: unknown } | null> };
        const stored = (await store.getDataModel(app.id, app.userId))?.model ?? {};
        model = (nodeRequire('../../appStudio/dataModelParts.mts') as typeof import('../../appStudio/dataModelParts.mts')).splitModel(stored);
    }
    return changes.map((c) => ({ ...c, current: (c.target === 'definition' ? definition : model).get(c.part) ?? null }));
}

export interface DraftRouteDeps {
    requireAuth?: RequestHandler;
    requireManageApps?: RequestHandler;
    gateOwnedApp?: RequestHandler;
    gateBuildableApp?: RequestHandler;
    partDeps?: () => PartDeps;
    confirmOther?: ConfirmOther;
    decidedNotice?: DecidedNotice;
    settledNotice?: SettledNotice;
    userOf?: (req: Request) => string;
}

const send = (res: Response, out: { status: number; body: Obj }): void => { res.status(out.status).json(out.body); };

/** What deciding a waiting change needs from the router that mounts it. */
interface DecideCtx {
    partDeps: () => PartDeps;
    parts: () => Parts;
    userOf: (req: Request) => string;
    confirmOther: ConfirmOther;
    decidedNotice: DecidedNotice;
    settleIfDone: (app: App, d: PartDeps) => Promise<void>;
}

/** The owner turns a waiting change down: the builder is told, with the reason. */
async function rejectChange(c: DecideCtx, d: PartDeps, app: App, change: PendingChange, req: Request): Promise<Obj> {
    const reason = String((req.body as { reason?: string } | undefined)?.reason ?? '').trim();
    if (!await d.pending().decideChange(app.id, change.id, 'rejected', c.userOf(req), change.updatedAt)) {
        throw (await d.pending().getChange(app.id, change.id))?.status === 'pending' ? movedError() : new HttpError(409, 'already_decided', 'This change was already decided.');
    }
    await d.audit('studio_app_change_rejected', app, c.userOf(req), { changeId: change.id, part: change.part, builderId: change.createdBy, ...(reason ? { reason } : {}) });
    await c.decidedNotice(app, change.createdBy, 'rejected', reason);
    await c.settleIfDone(app, d);
    return { rejected: true };
}

/** The owner applies a waiting change, with their answers to the check of the live app. */
async function confirmChange(c: DecideCtx, d: PartDeps, app: App, change: PendingChange, req: Request): Promise<{ status: number; body: Obj }> {
    const b = (req.body ?? {}) as { goLiveAcks?: string[]; removedNameReasons?: unknown[]; onUnconvertible?: 'refuse' | 'clear' };
    const answers: ConfirmAnswers = { acks: b.goLiveAcks ?? [], reasons: b.removedNameReasons ?? [], ...(b.onUnconvertible ? { onUnconvertible: b.onUnconvertible } : {}) };
    const out = change.target === 'definition'
        ? await c.parts().confirmChange(d, app, c.userOf(req), change)
        : await c.confirmOther(app, c.userOf(req), change, answers);
    if (out.status === 200) {
        await c.decidedNotice(app, change.createdBy, 'confirmed', '');
        await c.settleIfDone(app, d);
    }
    return out;
}

/** The handler of a confirm or a reject of one waiting change, for the owner of the app. */
function decider(c: DecideCtx) {
    return (verdict: 'confirm' | 'reject') => async (req: Request, res: Response): Promise<void> => {
        const app = res.locals.ownedApp as App;
        const d = c.partDeps();
        const change = await d.pending().getChange(app.id, String(req.params.changeId));
        if (!change) throw new HttpError(404, 'not_found', 'No such change of this app.');
        // The owner decides the change they were shown: one the builder added to since is shown again first.
        // Required: the owner decides the change as it was shown to them, never one read here.
        const seenAt = String((req.body as { seen?: string } | undefined)?.seen ?? '');
        if (change.status === 'pending' && seenAt !== change.updatedAt) throw movedError();
        if (verdict === 'reject') res.json(await rejectChange(c, d, app, change, req));
        else send(res, await confirmChange(c, d, app, change, req));
    };
}

export function makeDraftRouter(deps: DraftRouteDeps = {}): Router {
    const router = express.Router();
    const access = (): Record<string, RequestHandler> => nodeRequire('./access');
    const requireAuth: RequestHandler = deps.requireAuth || (nodeRequire('../../auth/permissions') as { requireAuth: RequestHandler }).requireAuth;
    const requireManageApps: RequestHandler = deps.requireManageApps || access().requireManageApps;
    const gateOwnedApp: RequestHandler = deps.gateOwnedApp || access().gateOwnedApp;
    const gateBuildableApp: RequestHandler = deps.gateBuildableApp || access().gateBuildableApp;
    const parts = (): Parts => nodeRequire('../../usecases/studioApps/saveParts.mts') as Parts;
    const partDeps = deps.partDeps || ((): PartDeps => (nodeRequire('../../usecases/studioApps/partDeps.mts') as typeof import('../../usecases/studioApps/partDeps.mts')).defaultPartDeps());
    const userOf = deps.userOf || ((req: Request): string => (nodeRequire('../../core/http/sessionUser') as { sessionUser: (r: Request) => { id: string } }).sessionUser(req).id);
    // A held data model change is applied by its own use case, object by object.
    const confirmOther: ConfirmOther = deps.confirmOther || (async (app, ownerId, change, answers) => {
        const m = nodeRequire('../../usecases/studioApps/saveModelParts.mts') as typeof import('../../usecases/studioApps/saveModelParts.mts');
        const d = (nodeRequire('../../usecases/studioApps/modelDeps.mts') as typeof import('../../usecases/studioApps/modelDeps.mts')).defaultModelDeps();
        return m.confirmModelChange(d, app, ownerId, change, answers);
    });
    const decidedNotice: DecidedNotice = deps.decidedNotice || ((app, builderId, verdict, reason) =>
        (nodeRequire('../../appStudio/buildNotices.mts') as typeof import('../../appStudio/buildNotices.mts')).changeDecided(app, builderId, verdict, reason));
    const settledNotice: SettledNotice = deps.settledNotice || ((app) =>
        (nodeRequire('../../appStudio/buildNotices.mts') as typeof import('../../appStudio/buildNotices.mts')).waitingSettled(app));
    const settleIfDone = async (app: App, d: PartDeps): Promise<void> => {
        if (!(await d.pending().listChanges(app.id, 'pending')).length) await settledNotice(app);
    };

    router.get('/:id/draft', requireAuth, gateBuildableApp, validate({ params: AppParams }), async (_req: Request, res: Response) => {
        const app = res.locals.buildApp as App;
        const draft = await parts().readDraft(partDeps(), app.id);
        if (!draft) throw new HttpError(404, 'not_found', 'App not found');
        const { definitionForViewer } = nodeRequire('../../appStudio/codePolicy.mts') as { definitionForViewer: <T>(d: T, org?: string | null) => Promise<T> };
        const { appBudgets } = nodeRequire('../../appStudio/appBudgets.mts') as typeof import('../../appStudio/appBudgets.mts');
        const budgets = appBudgets();
        const limit = (n: number) => (Number.isFinite(n) ? n : 0);
        // The app's meta as its owner reads it from GET /:id (name, icon, publication state), without the
        // draft: a builder opens the editor from this answer, also for an app that is not published.
        const { sanitizeAppRow } = nodeRequire('../../usecases/studioApps/appHelpers') as { sanitizeAppRow: (row: unknown) => Obj };
        const { definition: _draft, ...meta } = sanitizeAppRow(app);
        if (meta.publishedDefinition) meta.publishedDefinition = await definitionForViewer(meta.publishedDefinition, app.organizationId);
        // What the caller may do here, from the one decision table: the editor hides or marks the owner's parts.
        const { rightsOf } = nodeRequire('../../appStudio/buildRights.mts') as typeof import('../../appStudio/buildRights.mts');
        res.json({
            ...draft, definition: await definitionForViewer(draft.definition, app.organizationId), role: res.locals.buildRole, rights: rightsOf(res.locals.buildRole), meta,
            budgets: { screenNodes: limit(budgets.screenNodes), screenBytes: limit(budgets.screenBytes), screens: limit(budgets.screens) },
        });
    });

    router.put('/:id/draft', requireAuth, gateBuildableApp, validate({ params: AppParams, body: SaveBody }), async (req: Request, res: Response) => {
        const saves = ((req.body as { saves: PartSave[] }).saves).map((s) => ({ part: s.part, baseRevision: s.baseRevision, content: s.content ?? null }));
        send(res, await parts().saveParts(partDeps(), res.locals.buildApp as App, res.locals.buildRole, userOf(req), saves));
    });

    // The steps changed since a saved version, named by their stable ids (appStudio/stepDiff.mts).
    router.get('/:id/draft/step-diff', requireAuth, gateBuildableApp, validate({ params: AppParams, query: DiffQuery }), async (req: Request, res: Response) => {
        const app = res.locals.buildApp as App;
        const store = nodeRequire('../../stores/studioAppStore') as { getVersion: (a: string, v: string, o: string) => Promise<{ definition: unknown } | null> };
        const [version, draft] = await Promise.all([store.getVersion(app.id, String(req.query.versionId), app.userId), parts().readDraft(partDeps(), app.id)]);
        if (!version || !draft) throw new HttpError(404, 'not_found', 'No such version of this app.');
        const { diffDefinitionSteps } = nodeRequire('../../appStudio/stepDiff.mts') as typeof import('../../appStudio/stepDiff.mts');
        res.json({ versionId: String(req.query.versionId), ...diffDefinitionSteps(version.definition, draft.definition) });
    });

    router.get('/:id/pending-changes', requireAuth, gateBuildableApp, validate({ params: AppParams, query: ListQuery }), async (req: Request, res: Response) => {
        const status = typeof req.query.status === 'string' ? req.query.status : 'pending';
        const app = res.locals.buildApp as App & { definition?: unknown };
        const changes = await partDeps().pending().listChanges(app.id, status === 'all' ? null : status as 'pending');
        res.json({ changes: await withStoredParts(app, changes) });
    });

    const decide = decider({ partDeps, parts, userOf, confirmOther, decidedNotice, settleIfDone });
    router.post('/:id/pending-changes/:changeId/confirm', requireAuth, requireManageApps, gateOwnedApp, validate({ params: ChangeParams, body: ConfirmBody }), decide('confirm'));
    router.post('/:id/pending-changes/:changeId/reject', requireAuth, requireManageApps, gateOwnedApp, validate({ params: ChangeParams, body: RejectBody }), decide('reject'));

    return router;
}
