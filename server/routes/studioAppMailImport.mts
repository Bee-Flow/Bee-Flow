/**
 * App Studio: the dry run of a mailbox connector's file import, mounted at /api/studio-apps next
 * to the connectors router (index.js).
 *
 *   POST /:id/data/connectors/:connectorId/import-preview
 *
 * Which attached files the next sync would import from the SAVED connector, and their first rows
 * as they would land in the table (appStudio/mailboxFileImportRun.mts). Nothing is written.
 *
 * Owner only, like the connectors router's /verify and /inspect: it reads the owner's mailbox and
 * downloads files with the owner's credentials. Anyone else gets the uniform 404, so ownership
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
};

const express = nodeRequire('express') as typeof import('express');
const { validate } = nodeRequire('../core/http/validate.js') as { validate: (schemas: Record<string, unknown>) => Handler };
const { bodyOf } = nodeRequire('../core/http/schemaParts.js') as { bodyOf: (shape: Obj, what: string) => unknown };

function defaultDeps(): MailImportRouteDeps {
    return {
        getApp: (id) => nodeRequire('../stores/studioAppStore.js').getStudioApp(id),
        getModel: async (app) => (await nodeRequire('../stores/studioAppDataStore.js').getDataModel(app.id, app.userId))?.model || null,
        preview: (app, model, connector) => {
            const sync = nodeRequire('../appStudio/connectorSync.js')._defaultDeps();
            const { previewFileImport } = nodeRequire('../appStudio/mailboxFileImportRun.mts');
            return previewFileImport(app, model, connector, { writeRecordBatch: sync.writeRecordBatch, compileKeyIndex: sync.compileKeyIndex, query: sync.query });
        },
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
    return router;
}

export const studioAppMailImportRouter = mailImportRouter();
