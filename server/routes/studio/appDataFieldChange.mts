/**
 * The change route of a field the live version reads (appStudio/goLive/fieldChangeRoute.mts):
 *
 *   POST /:id/data/tables/:tableId/fields/:fieldId/change/preview   the steps with their counts, nothing written
 *   POST /:id/data/tables/:tableId/fields/:fieldId/change           steps 1 and 2: the new field, its rule, the fill job
 *   GET  /:id/data/field-changes                                    the routes of the app
 *   POST /:id/data/field-changes/:changeId/switch                   step 3: the draft reads the new field
 *   POST /:id/data/field-changes/:changeId/finish  { handled? }     step 5: the rule and the old field go
 *   POST /:id/data/field-changes/:changeId/cancel                   stops a route before the switch
 *
 * Every route loads the app through loadOwnedApp first. The steps that change the data model or
 * start a job are the owner's (a job rewrites the table, like the derive routes). The route table
 * is in routes/studioAppData.js.
 */

import { createRequire } from 'node:module';
import type { Request, Response } from 'express';
import {
    cancelFieldChange, finishFieldChange, listFieldChanges, proposeFieldChange, startFieldChange, switchFieldChange,
} from '../../appStudio/goLive/fieldChangeRoute.mts';
import type { FieldChange } from '../../appStudio/goLive/fieldChangeRoute.mts';
import { answerError } from './appDataRestore.mts';

const nodeRequire = createRequire(import.meta.url);
type App = { id: string; userId: string; organizationId?: string | null };
const { loadOwnedApp } = nodeRequire('./appDataContext') as { loadOwnedApp: (req: Request, res: Response) => Promise<App | null> };
const { sessionUser } = nodeRequire('../../core/http/sessionUser') as { sessionUser: (req: Request) => { id: string } };

type FieldParams = { id: string; tableId: string; fieldId: string };
type ChangeParams = { id: string; changeId: string };
type ChangeBody = { change?: FieldChange };

/** The app, and for a step that writes, only for its owner (403 owner_only). */
async function appFor(req: Request, res: Response, ownerOnly: boolean): Promise<App | null> {
    const app = await loadOwnedApp(req, res);
    if (!app) return null;
    if (ownerOnly && sessionUser(req).id !== app.userId) {
        res.status(403).json({ error: 'Only the owner of the app can run a field change: its job rewrites the table.', code: 'owner_only' });
        return null;
    }
    return app;
}

export async function previewChange(req: Request<FieldParams, unknown, ChangeBody>, res: Response): Promise<void> {
    try {
        const app = await appFor(req as unknown as Request, res, false);
        if (!app) return;
        res.json({ proposal: await proposeFieldChange(app, { tableId: req.params.tableId, fieldId: req.params.fieldId, change: req.body?.change ?? {} }) });
    } catch (err) { answerError(res, err, 'fieldChange.preview'); }
}

export async function startChange(req: Request<FieldParams, unknown, ChangeBody>, res: Response): Promise<void> {
    try {
        const app = await appFor(req as unknown as Request, res, true);
        if (!app) return;
        const out = await startFieldChange(app, { tableId: req.params.tableId, fieldId: req.params.fieldId, change: req.body?.change ?? {}, actorId: sessionUser(req as unknown as Request).id });
        res.json({ change: out.change, jobId: out.jobId });
    } catch (err) { answerError(res, err, 'fieldChange.start'); }
}

export async function listChanges(req: Request<{ id: string }>, res: Response): Promise<void> {
    try {
        const app = await appFor(req as unknown as Request, res, false);
        if (!app) return;
        res.json({ changes: await listFieldChanges(app) });
    } catch (err) { answerError(res, err, 'fieldChange.list'); }
}

type StepBody = { handled?: string[] };
type StepFn = (app: App, id: string, actorId: string, body: StepBody) => Promise<object>;

function stepHandler(step: StepFn, where: string) {
    return async (req: Request<ChangeParams, unknown, StepBody>, res: Response): Promise<void> => {
        try {
            const app = await appFor(req as unknown as Request, res, true);
            if (!app) return;
            res.json(await step(app, req.params.changeId, sessionUser(req as unknown as Request).id, req.body ?? {}));
        } catch (err) { answerError(res, err, where); }
    };
}

export const switchChange = stepHandler((app, id, actor) => switchFieldChange(app, id, actor), 'fieldChange.switch');
// `handled`: the code components and tests the owner says they changed (a word in code cannot be read for sure).
export const finishChange = stepHandler((app, id, actor, body) => finishFieldChange(app, id, actor, undefined, body.handled ?? []), 'fieldChange.finish');
export const cancelChange = stepHandler((app, id, actor) => cancelFieldChange(app, id, actor), 'fieldChange.cancel');
