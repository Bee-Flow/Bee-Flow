/**
 * App Studio: what a mailbox connector brings in, shown before anything is written. Mounted at
 * /api/studio-apps next to the connectors router (index.js).
 *
 *   POST /:id/data/connectors/:connectorId/import-preview  the files the next sync would import
 *   GET  /:id/data/connectors/:connectorId/import-log      the files earlier syncs handled
 *   POST /:id/data/connectors/:connectorId/mail-sample     "Test it": the newest messages as rows
 *   POST /:id/data/connectors/:connectorId/file-sample     the newest matching attached file, its
 *                                                          sheets and first rows, the table it proposes
 *   POST /:id/data/connectors/:connectorId/import-log/:entryId/import-again
 *                                                          fetch a skipped file again and import it with
 *                                                          the current settings and limits
 *   POST /:id/data/connectors/:connectorId/import-now      import the newest matching file in the
 *                                                          mailbox, also when a sync stored its mail before
 *
 * The preview shows which attached files the next sync would import from the SAVED connector, and
 * their first rows as they would land in the table (appStudio/mailboxFileImportRun.mts). The log
 * lists the files earlier syncs handled, newest first (stores/studioAppData/mailFileImports.mts).
 * The samples read the SAVED connector's mailbox (appStudio/mailboxSamples.mts); the file sample
 * takes the import settings being edited in its body, so a person can look at a file before the
 * import has a table, and says whether the import log has that file as imported. Nothing is
 * written by any of them, except "import again", which runs the import of one skipped file
 * (appStudio/mailboxFileImportAgain.mts), and "import now", which imports the newest matching file
 * (appStudio/mailboxFileImportNow.mts; a file already imported, or one an attempt is importing, is
 * left alone). Both answer with the outcome when the file is done within IMPORT_AGAIN_WAIT_MS, else
 * 202 while it goes on in the background (a large file shows its progress in the log). They share
 * one limiter bucket.
 *
 * Owner only, like the connectors router's /verify and /inspect: they read the owner's mailbox and
 * download files with the owner's credentials, and the log names the files of that mailbox. Anyone
 * else gets the uniform 404, so ownership cannot be probed; manage_apps is asked as for every
 * authoring route of a connector.
 */

import { createRequire } from 'node:module';
import type { NextFunction, Request, Response } from 'express';

const nodeRequire = createRequire(import.meta.url);

type Handler = (req: Request, res: Response, next: NextFunction) => unknown;
type Obj = Record<string, unknown>;
type App = { id: string; userId: string; organizationId?: string | null };
type Model = { tables?: Obj[]; connectors?: Obj[] };
type Req = Request<{ id: string; connectorId: string; entryId?: string }>;

export type MailImportRouteDeps = {
    getApp: (id: string) => Promise<App | null>;
    getModel: (app: App) => Promise<Model | null>;
    preview: (app: App, model: Model, connector: Obj) => Promise<Obj>;
    importLog: (appId: string, connectorId: string, limit: number) => Promise<unknown[]>;
    mailSample?: (app: App, connector: Obj) => Promise<Obj>;
    fileSample?: (app: App, connector: Obj, settings: Obj) => Promise<Obj>;
    importAgain?: (app: App, model: Model, connector: Obj, entryId: string) => Promise<Obj>;
    importNow?: (app: App, model: Model, connector: Obj) => Promise<NowStart>;
    /** How long "import again" and "import now" wait for the outcome before they answer 202. */
    waitMs?: number;
};

/** What "import now" found before its import runs (appStudio/mailboxFileImportNow.mts). */
type NowStart =
    | { outcome: 'none'; code: string; file?: string }
    | { outcome: 'running'; file: string }
    | { outcome: 'started'; file: string; done: Promise<Obj> };

/** How long "import again" (and "import now") waits for a small file's outcome before it answers that it goes on. */
export const IMPORT_AGAIN_WAIT_MS = 4000;

const express = nodeRequire('express') as typeof import('express');
const { validate } = nodeRequire('../core/http/validate.js') as { validate: (schemas: Record<string, unknown>) => Handler };
const { connectorErrorBody } = nodeRequire('../appStudio/mailboxErrors.mts') as { connectorErrorBody: (err: unknown, o: { owner: boolean }) => Obj };
const { z, bodyOf, queryOf, closedObject, worded, wholeNumber, choice } = nodeRequire('../core/http/schemaParts.js') as typeof import('../core/http/schemaParts.js');
const { IMPORT_FORMATS } = nodeRequire('../appStudio/mailboxFileImport.mts') as { IMPORT_FORMATS: readonly string[] };

/** Entries one answer holds at most. */
const LOG_PAGE_MAX = 200;
const LOG_PAGE_DEFAULT = 50;
const LOG_LIMIT_TEXT = `limit is a whole number from 1 to ${LOG_PAGE_MAX}.`;
const ConnectorParams = closedObject({
    id: worded('id is the app id.').max(200, 'id is the app id.').min(1, 'id is the app id.'),
    connectorId: worded('connectorId is the id of a mailbox connector.').max(200, 'connectorId is the id of a mailbox connector.').min(1, 'connectorId is the id of a mailbox connector.'),
}, 'A connector address');
const EntryParams = closedObject({
    id: worded('id is the app id.').max(200, 'id is the app id.').min(1, 'id is the app id.'),
    connectorId: worded('connectorId is the id of a mailbox connector.').max(200, 'connectorId is the id of a mailbox connector.').min(1, 'connectorId is the id of a mailbox connector.'),
    entryId: wholeNumber('entryId is the id of an entry of the import log.', { min: 1 }),
}, 'An import log entry');
const LogQuery = queryOf({ limit: wholeNumber(LOG_LIMIT_TEXT, { min: 1, max: LOG_PAGE_MAX }).optional() }, 'An import log');

/** A short text of at most `max` characters, refused with `message`. */
const text = (message: string, max: number) => worded(message).trim().min(1, message).max(max, message);
const FIELD_TEXT = 'fields is a list of { key, name?, type, format? }: the fields of the table the rows would go into.';
/** The import settings being edited, and the fields of the table they would fill (for the fit). */
const ROW_FILTER_TEXT = 'rowFilter is the formula that decides which rows are imported (at most 8000 characters).';
const FileSampleBody = bodyOf({
    fileTypes: z.array(choice([...IMPORT_FORMATS] as [string, ...string[]], `fileTypes lists one or more of ${IMPORT_FORMATS.join(', ')}.`), { error: 'fileTypes is a list of file types.' })
        .max(IMPORT_FORMATS.length, 'fileTypes lists each type once.').optional(),
    nameContains: text('nameContains is a short piece of a file name (at most 100 characters).', 100).optional(),
    sheet: z.union([text('sheet is a worksheet name or its position from 1.', 100), z.number().int().min(1).max(100)], { error: 'sheet is a worksheet name or its position from 1.' }).optional(),
    headerRow: z.number({ error: 'headerRow is a whole number from 1 to 50.' }).int('headerRow is a whole number from 1 to 50.').min(1, 'headerRow is a whole number from 1 to 50.').max(50, 'headerRow is a whole number from 1 to 50.').optional(),
    columns: z.record(text('columns maps field keys to column names.', 63), text('columns maps field keys to column names.', 200), { error: 'columns maps field keys to column names in the file.' }).optional(),
    fileNameField: text('fileNameField is the key of the field that gets the attachment name.', 63).optional(),
    fields: z.array(closedObject({
        key: text(FIELD_TEXT, 63), name: text(FIELD_TEXT, 200).optional(), type: text(FIELD_TEXT, 20), format: text(FIELD_TEXT, 10).optional(),
    }, 'A field'), { error: FIELD_TEXT }).max(200, 'fields holds at most 200 fields.').optional(),
    // The filter's own wording is checked when the sample runs: one that cannot be read is shown with its reason.
    rowFilter: z.string({ error: ROW_FILTER_TEXT }).max(8000, ROW_FILTER_TEXT).optional(),
}, 'A file sample');

function defaultDeps(): MailImportRouteDeps {
    const samples = () => nodeRequire('../appStudio/mailboxSamples.mts');
    return {
        getApp: (id) => nodeRequire('../stores/studioAppStore.js').getStudioApp(id),
        getModel: async (app) => (await nodeRequire('../stores/studioAppDataStore.js').getDataModel(app.id, app.userId))?.model || null,
        preview: (app, model, connector) => {
            const sync = nodeRequire('../appStudio/connectorSync.js')._defaultDeps();
            const { previewFileImport } = nodeRequire('../appStudio/mailboxFileImportPreview.mts');
            return previewFileImport(app, model, connector, { writeRecordBatch: sync.writeRecordBatch, compileKeyIndex: sync.compileKeyIndex, query: sync.query });
        },
        importLog: (appId, connectorId, limit) => nodeRequire('../stores/studioAppData/mailFileImports.mts').mailFileImportStore().list(appId, connectorId, limit),
        mailSample: (app, connector) => samples().mailSample(app, connector),
        fileSample: (app, connector, settings) => samples().fileSample(app, connector, settings),
        importAgain: (app, model, connector, entryId) => {
            const sync = nodeRequire('../appStudio/connectorSync.js')._defaultDeps();
            const { importAgain } = nodeRequire('../appStudio/mailboxFileImportAgain.mts');
            return importAgain(app, model, connector, entryId, { writeRecordBatch: sync.writeRecordBatch, compileKeyIndex: sync.compileKeyIndex, query: sync.query });
        },
        importNow: (app, model, connector) => {
            const sync = nodeRequire('../appStudio/connectorSync.js')._defaultDeps();
            const { importNow } = nodeRequire('../appStudio/mailboxFileImportNow.mts');
            return importNow(app, model, connector, { writeRecordBatch: sync.writeRecordBatch, compileKeyIndex: sync.compileKeyIndex, query: sync.query });
        },
    };
}

/** The outcome of an import as the answer shows it. */
function againAnswer(result: Obj): Obj {
    return 'rows' in result
        ? { done: true, outcome: 'imported', rows: result.rows, counts: result.counts ?? null }
        : { done: true, outcome: 'skipped', code: result.code ?? null, message: result.message ?? null };
}

/**
 * Answer an import's outcome when it is quick, else 202 while it goes on. `extra` goes into either
 * answer ("import now" names its file); `what` names the action in the log line, which has a code only.
 */
async function answerWhenQuick(deps: MailImportRouteDeps, loaded: Loaded, run: Promise<Obj>, res: Response, { extra, what }: { extra: Obj; what: string }): Promise<void> {
    // A refusal before the import starts (not retryable, no table) is the answer itself.
    let settled = false;
    const outcome = run.then((r) => { settled = true; return r; });
    const waited = await Promise.race([outcome, new Promise<null>((resolve) => { setTimeout(() => resolve(null), deps.waitMs ?? IMPORT_AGAIN_WAIT_MS).unref(); })]);
    if (settled && waited) { res.json({ ok: true, ...againAnswer(waited), ...extra }); return; }
    outcome.catch((e: unknown) => {
        const log = nodeRequire('../telemetry/log') as { warn: (m: string) => void };
        log.warn(`[MailFileImport] ${loaded.app.id}/${String(loaded.connector.id)}: ${what} stopped: ${String((e as { code?: unknown })?.code || 'error')}`);
    });
    res.status(202).json({ ok: true, done: false, ...extra });
}

/** Run "import again"; answer its outcome when it is quick, else 202 while it goes on. */
async function startAgain(deps: MailImportRouteDeps, loaded: Loaded, entryId: string, res: Response): Promise<void> {
    const run = (deps.importAgain as NonNullable<MailImportRouteDeps['importAgain']>)(loaded.app, loaded.model, loaded.connector, entryId);
    await answerWhenQuick(deps, loaded, run, res, { extra: {}, what: 'import again' });
}

/**
 * Run "import now": nothing to import and an attempt already running are answered at once (the
 * latter as 202, like an import that goes on); a started import like "import again". Every answer
 * with a file names it.
 */
async function startNow(deps: MailImportRouteDeps, loaded: Loaded, res: Response): Promise<void> {
    const start = await (deps.importNow as NonNullable<MailImportRouteDeps['importNow']>)(loaded.app, loaded.model, loaded.connector);
    if (start.outcome === 'none') { res.json({ ok: true, done: true, outcome: 'none', code: start.code, ...(start.file ? { file: start.file } : {}) }); return; }
    if (start.outcome === 'running') { res.status(202).json({ ok: true, done: false, file: start.file }); return; }
    await answerWhenQuick(deps, loaded, start.done, res, { extra: { file: start.file }, what: 'import now' });
}

/**
 * Sign-in, manage_apps, and a limiter: the sync limiter for the preview, the run limiter for the
 * samples (they are "Test it", the same read as running the connector), a bucket of its own for
 * "import again" and "import now" (each hit fetches and writes one file), and the job-status
 * limiter for the log: the screen reads it every few seconds while a file is importing, far more
 * often than the sync limiter allows in a minute (a large file takes minutes), and the read is one
 * indexed query of the core database.
 */
function defaultGates(limiter: 'connectorSyncLimiter' | 'connectorRunLimiter' | 'importAgainLimiter' | 'jobStatusLimiter'): Handler[] {
    const { requireAuth } = nodeRequire('../auth/permissions.js') as { requireAuth: Handler };
    const { requireManageApps } = nodeRequire('./studioApps/access.js') as { requireManageApps: Handler };
    const limiters = nodeRequire('../appStudio/rateLimits.js') as Record<typeof limiter, Handler>;
    return [requireAuth, requireManageApps, limiters[limiter]];
}

/** A connector or mailbox failure as an answer (to the owner); anything else goes on to the terminal handler. */
function sendFailure(res: Response, next: NextFunction, err: unknown): void {
    const e = err as { status?: unknown };
    const status = Number.isInteger(e?.status) ? Number(e.status) : 500;
    if (status < 400 || status >= 600 || status === 500) { next(err); return; }
    res.status(status).json(connectorErrorBody(err, { owner: true }));
}

type Loaded = { app: App; model: Model; connector: Obj };

/** The owner's app, its model and the mailbox connector the path names; answers the 404 itself and returns null. */
async function loadOwnedMailbox(req: Req, res: Response, deps: MailImportRouteDeps): Promise<Loaded | null> {
    const userId = (req.session as unknown as { user?: { id?: string } })?.user?.id;
    const app = await deps.getApp(req.params.id);
    if (!app || app.userId !== userId) { res.status(404).json({ error: 'App not found' }); return null; }
    const model = await deps.getModel(app);
    const connector = (model?.connectors || []).find((c) => c && c.id === req.params.connectorId) || null;
    if (!model || !connector || connector.kind !== 'mailbox') { res.status(404).json({ error: 'Connector not found' }); return null; }
    return { app: { id: app.id, userId: app.userId, organizationId: app.organizationId || null }, model, connector };
}

/** A POST that reads the owner's mailbox: the loader, the work, and the failure answer around it. */
function ownerPost(deps: MailImportRouteDeps, work: (loaded: Loaded, req: Req, res: Response) => Promise<void>) {
    return async (req: Req, res: Response, next: NextFunction) => {
        try {
            const loaded = await loadOwnedMailbox(req, res, deps);
            if (loaded) await work(loaded, req, res);
        } catch (err) {
            sendFailure(res, next, err);
        }
    };
}

/** The router, with its gates and its reads injectable for a test (`gates` alone stands for both kinds). */
export function mailImportRouter({ deps = defaultDeps(), gates, sampleGates }: { deps?: MailImportRouteDeps; gates?: Handler[]; sampleGates?: Handler[] } = {}) {
    const router = express.Router();
    const syncGates = gates ?? defaultGates('connectorSyncLimiter');
    const runGates = sampleGates ?? gates ?? defaultGates('connectorRunLimiter');
    const againGates = gates ?? defaultGates('importAgainLimiter');
    const logGates = gates ?? defaultGates('jobStatusLimiter');
    const small = express.json({ limit: '8kb' });
    const path = (tail: string) => `/:id/data/connectors/:connectorId/${tail}`;
    const samples = { ...defaultDeps(), ...deps };
    router.post(path('import-preview'), ...syncGates, small, validate({ params: ConnectorParams, body: bodyOf({}, 'Previewing a file import') }),
        ownerPost(deps, async ({ app, model, connector }, _req, res) => {
            if (!connector.fileImport) { res.status(400).json({ error: 'This connector does not import files', code: 'no_file_import' }); return; }
            res.json({ ok: true, ...(await deps.preview(app, model, connector)) });
        }));
    router.post(path('mail-sample'), ...runGates, small, validate({ params: ConnectorParams, body: bodyOf({}, 'Testing a mailbox') }),
        ownerPost(deps, async ({ app, connector }, _req, res) => {
            res.json({ ok: true, ...(await (samples.mailSample as NonNullable<MailImportRouteDeps['mailSample']>)(app, connector)) });
        }));
    router.post(path('file-sample'), ...runGates, express.json({ limit: '64kb' }), validate({ params: ConnectorParams, body: FileSampleBody }),
        ownerPost(deps, async ({ app, connector }, req, res) => {
            res.json({ ok: true, ...(await (samples.fileSample as NonNullable<MailImportRouteDeps['fileSample']>)(app, connector, (req.body || {}) as Obj)) });
        }));
    router.post(path('import-log/:entryId/import-again'), ...againGates, small, validate({ params: EntryParams, body: bodyOf({}, 'Importing a file again') }),
        ownerPost(samples, async (loaded, req, res) => {
            if (!loaded.connector.fileImport) { res.status(400).json({ error: 'This connector does not import files', code: 'no_file_import' }); return; }
            await startAgain(samples, loaded, String(req.params.entryId), res);
        }));
    router.post(path('import-now'), ...againGates, small, validate({ params: ConnectorParams, body: bodyOf({}, 'Importing the newest file now') }),
        ownerPost(samples, async (loaded, _req, res) => {
            if (!loaded.connector.fileImport) { res.status(400).json({ error: 'This connector does not import files', code: 'no_file_import' }); return; }
            await startNow(samples, loaded, res);
        }));
    router.get(path('import-log'), ...logGates, validate({ params: ConnectorParams, query: LogQuery }),
        async (req: Req, res: Response, next: NextFunction) => {
            try {
                const loaded = await loadOwnedMailbox(req, res, deps);
                if (!loaded) return;
                const limit = (req.query as { limit?: number }).limit ?? LOG_PAGE_DEFAULT;
                res.json({ ok: true, entries: await deps.importLog(loaded.app.id, req.params.connectorId, limit) });
            } catch (err) {
                next(err);
            }
        });
    return router;
}

export const studioAppMailImportRouter = mailImportRouter();
