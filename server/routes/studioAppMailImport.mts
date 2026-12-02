/**
 * App Studio: the dry run of a mailbox connector's file import, mounted at /api/studio-apps next
 * to the connectors router (index.js).
 *
 *   POST /:id/data/connectors/:connectorId/import-preview
 *   GET  /:id/data/connectors/:connectorId/import-log
 *
 * The preview shows which attached files the next sync would import from the SAVED connector, and
 * their first rows as they would land in the table (appStudio/mailboxFileImportRun.mts). Nothing
 * is written. The log lists the files earlier syncs handled, newest first, imported or skipped
 * with the reason (stores/studioAppData/mailFileImports.mts).
 *
 * Owner only, like the connectors router's /verify and /inspect: the preview reads the owner's mailbox and
 * downloads files with the owner's credentials, and the log names the files of that mailbox. Anyone else gets the uniform 404, so ownership
 * cannot be probed; manage_apps is asked as for every authoring route of a connector.
 */

import { createRequire } from 'node:module';
import type { NextFunction, Request, Response } from 'express';

const nodeRequire = createRequire(import.meta.url);

type Handler = (req: Request, res: Response, next: NextFunction) => unknown;
type Obj = Record<string, unknown>;
type App = { id: string; userId: string; organizationId?: string | null };
type Model = { tables?: Obj[]; connectors?: Obj[] };

export type MailImportRouteDeps = {
    getApp: (id: string) => Promise<App | null>;
    getModel: (app: App) => Promise<Model | null>;
    preview: (app: App, model: Model, connector: Obj) => Promise<Obj>;
    importLog: (appId: string, connectorId: string, limit: number) => Promise<unknown[]>;
};

const express = nodeRequire('express') as typeof import('express');
const { validate } = nodeRequire('../core/http/validate.js') as { validate: (schemas: Record<string, unknown>) => Handler };
const { bodyOf, queryOf, closedObject, worded } = nodeRequire('../core/http/schemaParts.js') as {
    bodyOf: (shape: Obj, what: string) => unknown;
    queryOf: (shape: Obj, what: string) => unknown;
    closedObject: (shape: Obj, what: string) => unknown;
    worded: (message: string) => { max: (n: number, message: string) => { min: (n: number, message: string) => unknown; regex: (re: RegExp, message: string) => unknown } };
};

/** Entries one answer holds at most. */
const LOG_PAGE_MAX = 200;
const LOG_PAGE_DEFAULT = 50;
const LOG_LIMIT_TEXT = `limit is a whole number from 1 to ${LOG_PAGE_MAX}.`;
const LogParams = closedObject({
    id: worded('id is the app id.').max(200, 'id is the app id.').min(1, 'id is the app id.'),
    connectorId: worded('connectorId is the id of a mailbox connector.').max(200, 'connectorId is the id of a mailbox connector.').min(1, 'connectorId is the id of a mailbox connector.'),
}, 'An import log address');
const LogQuery = queryOf({ limit: (worded(LOG_LIMIT_TEXT).max(4, LOG_LIMIT_TEXT) as { regex: (re: RegExp, m: string) => { optional: () => unknown } }).regex(/^(?:[1-9]\d{0,2})$/, LOG_LIMIT_TEXT).optional() }, 'An import log');

function defaultDeps(): MailImportRouteDeps {
    return {
        getApp: (id) => nodeRequire('../stores/studioAppStore.js').getStudioApp(id),
        getModel: async (app) => (await nodeRequire('../stores/studioAppDataStore.js').getDataModel(app.id, app.userId))?.model || null,
        preview: (app, model, connector) => {
            const sync = nodeRequire('../appStudio/connectorSync.js')._defaultDeps();
            const { previewFileImport } = nodeRequire('../appStudio/mailboxFileImportRun.mts');
            return previewFileImport(app, model, connector, { writeRecordBatch: sync.writeRecordBatch, compileKeyIndex: sync.compileKeyIndex, query: sync.query });
        },
        importLog: (appId, connectorId, limit) => nodeRequire('../stores/studioAppData/mailFileImports.mts').mailFileImportStore().list(appId, connectorId, limit),
    };
}

function defaultGates(): Handler[] {
    const { requireAuth } = nodeRequire('../auth/permissions.js') as { requireAuth: Handler };
    const { requireManageApps } = nodeRequire('./studioApps/access.js') as { requireManageApps: Handler };
    const { connectorSyncLimiter } = nodeRequire('../appStudio/rateLimits.js') as { connectorSyncLimiter: Handler };
    return [requireAuth, requireManageApps, connectorSyncLimiter];
}

/** A connector or mailbox failure as an answer; anything else goes on to the terminal handler. */
function sendFailure(res: Response, next: NextFunction, err: unknown): void {
    const e = err as { status?: unknown; message?: string; code?: string; provider?: unknown };
    const status = Number.isInteger(e?.status) ? Number(e.status) : 500;
    if (status < 400 || status >= 600 || status === 500) { next(err); return; }
    res.status(status).json({
        error: e.message,
        ...(e.code ? { code: e.code } : {}),
        ...(typeof e.provider === 'string' && e.provider ? { provider: e.provider } : {}),
    });
}

/** The router, with its gates and its reads injectable for a test. */
export function mailImportRouter({ deps = defaultDeps(), gates = defaultGates() }: { deps?: MailImportRouteDeps; gates?: Handler[] } = {}) {
    const router = express.Router();
    router.post('/:id/data/connectors/:connectorId/import-preview', ...gates, express.json({ limit: '8kb' }), validate({ body: bodyOf({}, 'Previewing a file import') }),
        async (req: Request<{ id: string; connectorId: string }>, res: Response, next: NextFunction) => {
            try {
                const userId = (req.session as unknown as { user?: { id?: string } })?.user?.id;
                const app = await deps.getApp(req.params.id);
                if (!app || app.userId !== userId) { res.status(404).json({ error: 'App not found' }); return; }
                const model = await deps.getModel(app);
                const connector = (model?.connectors || []).find((c) => c && c.id === req.params.connectorId) || null;
                if (!model || !connector) { res.status(404).json({ error: 'Connector not found' }); return; }
                if (connector.kind !== 'mailbox' || !connector.fileImport) {
                    res.status(400).json({ error: 'This connector does not import files', code: 'no_file_import' });
                    return;
                }
                const preview = await deps.preview({ id: app.id, userId: app.userId, organizationId: app.organizationId || null }, model, connector);
                res.json({ ok: true, ...preview });
            } catch (err) {
                sendFailure(res, next, err);
            }
        });
    router.get('/:id/data/connectors/:connectorId/import-log', ...gates, validate({ params: LogParams, query: LogQuery }),
        async (req: Request<{ id: string; connectorId: string }>, res: Response, next: NextFunction) => {
            try {
                const userId = (req.session as unknown as { user?: { id?: string } })?.user?.id;
                const app = await deps.getApp(req.params.id);
                if (!app || app.userId !== userId) { res.status(404).json({ error: 'App not found' }); return; }
                const model = await deps.getModel(app);
                const connector = (model?.connectors || []).find((c) => c && c.id === req.params.connectorId) || null;
                if (!connector || connector.kind !== 'mailbox') { res.status(404).json({ error: 'Connector not found' }); return; }
                const asked = Number((req.query as { limit?: string }).limit);
                const limit = Number.isInteger(asked) && asked > 0 ? Math.min(asked, LOG_PAGE_MAX) : LOG_PAGE_DEFAULT;
                res.json({ ok: true, entries: await deps.importLog(app.id, req.params.connectorId, limit) });
            } catch (err) {
                next(err);
            }
        });
    return router;
}

export const studioAppMailImportRouter = mailImportRouter();
