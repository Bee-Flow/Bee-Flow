/**
 * The restore points of an app's data model (appStudio/goLive/restoreRemoval.mts):
 *
 *   GET  /:id/data/restore-points                                       the open points (fields, tables, counts)
 *   POST /:id/data/tables/:tableId/removed-fields/:fieldId/restore      "Restore removed field"
 *   POST /:id/data/tables/:tableId/restore                              a removed table back
 *   POST /:id/data/tables/:tableId/removed/erase   { keys } | { subject }  a person out of a removed raw table's point
 *
 * Who manages the app's data model only: every route loads the app through loadOwnedApp first.
 * The route table is in routes/studioAppData.js.
 */

import { createRequire } from 'node:module';
import type { Request, Response } from 'express';
import { openRestorePoints, restoreRemoval } from '../../appStudio/goLive/restoreRemoval.mts';
import { eraseFromRemovedTable } from '../../appStudio/goLive/restoreErase.mts';
import { restorePointDays } from '../../appStudio/goLive/restorePoints.mts';
import type { RemovedEraseInput } from '../../appStudio/goLive/restoreErase.mts';
import type { NameReason } from '../../appStudio/goLive/removedNames.mts';

const nodeRequire = createRequire(import.meta.url);
type App = { id: string; userId: string };
const { loadOwnedApp, handleErr } = nodeRequire('./appDataContext') as {
    loadOwnedApp: (req: Request, res: Response) => Promise<App | null>;
    handleErr: (res: Response, err: unknown, where: string) => void;
};
const { sessionUser } = nodeRequire('../../core/http/sessionUser') as { sessionUser: (req: Request) => { id: string } };
const { isPg } = nodeRequire('../../utils/engineFlag') as { isPg: () => boolean };

/**
 * A refusal with its own code, or the shared error answer. The check before publication answers as
 * it does for PUT /schema (`goLive`: its sentence, lines and what is missing), so the table panel
 * opens the same dialog a save opens and restores again with the answers.
 */
export function answerError(res: Response, err: unknown, where: string): void {
    const e = err as { status?: number; code?: string; message?: string; details?: unknown };
    if (typeof e?.status !== 'number' || e.status >= 500 || typeof e.code !== 'string') {
        handleErr(res, err, where);
        return;
    }
    const details = (e.details && typeof e.details === 'object' ? e.details : {}) as Record<string, unknown>;
    if (e.code.startsWith('golive.')) {
        res.status(e.status).json({ error: e.message, code: e.code, msg: details.msg ?? details.sentenceMsg ?? null, goLive: details });
        return;
    }
    res.status(e.status).json({ error: e.message, code: e.code, ...details });
}

export async function listRestorePoints(req: Request<{ id: string }, unknown, unknown, { tableId?: string }>, res: Response): Promise<void> {
    try {
        const app = await loadOwnedApp(req as unknown as Request, res);
        if (!app) return;
        const tableId = typeof req.query.tableId === 'string' && req.query.tableId ? req.query.tableId : null;
        // keepDays: how long a point made now keeps its values (0: until the app is removed), for the save dialogs;
        // keeps: whether a save keeps one at all (app data on Postgres: appStudio/goLive/migrationGuard.mts).
        res.json({ restorePoints: await openRestorePoints(app, tableId), keepDays: restorePointDays(), keeps: isPg() });
    } catch (err) { answerError(res, err, 'restorePoints.list'); }
}

type RestoreBody = { expectedVersion?: number; pointId?: string; goLiveAcks?: string[]; removedNameReasons?: NameReason[] };

/** The person's answers to the check before publication, as PUT /schema takes them. */
const answersOf = (body: RestoreBody | undefined): { acks: string[]; reasons: NameReason[] } => ({
    acks: body?.goLiveAcks ?? [], reasons: body?.removedNameReasons ?? [],
});

export async function restoreField(req: Request<{ id: string; tableId: string; fieldId: string }, unknown, RestoreBody>, res: Response): Promise<void> {
    try {
        const app = await loadOwnedApp(req as unknown as Request, res);
        if (!app) return;
        const out = await restoreRemoval(app, {
            tableId: req.params.tableId, fieldId: req.params.fieldId, pointId: req.body?.pointId ?? null,
            expectedVersion: req.body?.expectedVersion ?? null, actorId: sessionUser(req as unknown as Request).id, ...answersOf(req.body),
        });
        res.json({ success: true, ...out });
    } catch (err) { answerError(res, err, 'restorePoints.field'); }
}

export async function restoreTable(req: Request<{ id: string; tableId: string }, unknown, RestoreBody>, res: Response): Promise<void> {
    try {
        const app = await loadOwnedApp(req as unknown as Request, res);
        if (!app) return;
        const out = await restoreRemoval(app, {
            tableId: req.params.tableId, expectedVersion: req.body?.expectedVersion ?? null, actorId: sessionUser(req as unknown as Request).id,
            ...answersOf(req.body),
        });
        res.json({ success: true, ...out });
    } catch (err) { answerError(res, err, 'restorePoints.table'); }
}

/** A person, or source keys, out of what a removed raw table left behind (appStudio/goLive/restoreErase.mts). */
export async function eraseFromRemoved(req: Request<{ id: string; tableId: string }, unknown, RemovedEraseInput>, res: Response): Promise<void> {
    try {
        const app = await loadOwnedApp(req as unknown as Request, res);
        if (!app) return;
        res.json(await eraseFromRemovedTable(app, req.params.tableId, req.body ?? {}, sessionUser(req as unknown as Request).id));
    } catch (err) { answerError(res, err, 'restorePoints.erase'); }
}
