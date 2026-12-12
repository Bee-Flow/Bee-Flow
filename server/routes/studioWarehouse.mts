/**
 * App Studio: the warehouse of an app (raw tables and the sources that load them,
 * appStudio/warehouse/), mounted at /api/studio-apps next to the data routers (index.js). The
 * organisation's declaration is its own router, studioWarehouseOrg.mts at /api/studio-warehouse.
 *
 *   GET  /:id/warehouse                         200 { orgId, available, declaration, engine, sources, tables }
 *        Each source with its state (confirmed by the current owner, paused) and its last run;
 *        each raw table with its row count. No row of a raw table is read.
 *   GET  /:id/warehouse/runs?sourceId&limit     200 { runs }: the run log, newest first; every run, a
 *        failed one too, with status, rows, duration, error code and text, and `problem`: what went
 *        wrong as a key of studio_warehouse with its values and English (appStudio/warehouse/runProblem.mts)
 *   POST /:id/warehouse/sources/:sourceId/run   202 { jobId, existing }: a load queued by hand.
 *        409 warehouse_off | warehouse_consent_required | engine_pg_required | source_unconfirmed | source_paused
 *   POST /:id/warehouse/sources/confirm         { sourceIds? }  200 { confirmed }: the owner confirms the
 *        sources (all of them without sourceIds); they load as the owner from then on
 *   POST /:id/warehouse/sources/:sourceId/pause { paused }  200 { paused, cancelled }: pause (waiting loads
 *        are cancelled) or resume (`paused: false`); both are audited
 *   POST /:id/warehouse/tables/:tableId/erase   { keys } | { subject }  200 { keys, rows, rejects }:
 *        rows go from every registered copy and their keys are suppressed for later loads; a subject
 *        is compared as a whole value, without regard to case
 *
 *   GET  /:id/warehouse/integrations            200 { integrations: [{ id, label, tools: [{ name, label, rowsPath }] }] }:
 *        the integrations the person has connected and their actions that list rows, by name
 *   GET  /:id/warehouse/connections             200 { connections, note }: the owner's saved connections, by name
 *   POST /:id/warehouse/sources/plan            { step, source }  200: the wizard on a source not saved yet, with
 *        app_upsert_source's arguments: inspect, trial, or save it as a draft (unconfirmed) source
 *   POST /:id/warehouse/sources/:sourceId/inspect  200 the first page: columns with a profile, key and cursor
 *        candidates, the classification, a few rows with every person column as a profile
 *   POST /:id/warehouse/sources/:sourceId/trial    200 { mode, trial, rows }: the first page mapped, nothing written
 *   POST /:id/warehouse/sources/:sourceId/remove   { reason? }  200 { removed, sourceId, tableId, cancelledRuns }: the source and its
 *        raw table go in one save (the panel asked first); 409 source_in_use while a relation or a measure reads the table;
 *        422 reason_required when the table was part of the published app and no reason was given (overview: `wasLive`)
 *   POST /:id/warehouse/sources/:sourceId/settings { name?, everyMinutes?, fields?, formats?, subjectFields? }
 *        200 the saved source: what the owner changes by hand in the source panel (wizard.mts wizardSettings)
 *   GET  /:id/warehouse/ai-values               200 { objectIds }: the sources and raw tables whose person values the AI may read
 *   POST /:id/warehouse/ai-values               { objectId, enabled }  200 the same switch for one of them (audited)
 *        The wizard's reads answer 409 with the warehouse gate's code, 404 for an unknown source, and 422
 *        source_read_failed when the source refused, with `details.problem` (what went wrong, as above).
 *
 * The app routes are the owner's only, like the derive routes: a load runs as the owner with the
 * owner's connection, and an erase deletes the owner's rows. Anyone else gets the uniform 404, so
 * ownership cannot be probed; manage_apps is asked as for every authoring route. Each route has a
 * named limiter (STUDIO_WH_*_RPM).
 */

import { createRequire } from 'node:module';
import type { NextFunction, Request, Response } from 'express';
import type { ServiceDeps, WhApp } from '../appStudio/warehouse/warehouseService.mts';

const nodeRequire = createRequire(import.meta.url);

export type Handler = (req: Request, res: Response, next: NextFunction) => unknown;
type Service = typeof import('../appStudio/warehouse/warehouseService.mts');
type Wizard = typeof import('../appStudio/warehouse/wizard.mts');
type WizardDeps = import('../appStudio/warehouse/wizard.mts').WizardDeps;
type IntegrationChoice = import('../appStudio/warehouse/integrationChoices.mts').IntegrationChoice;
type CatalogApp = import('../appStudio/warehouse/integrationChoices.mts').CatalogApp;

const express = nodeRequire('express') as typeof import('express');
const { validate } = nodeRequire('../core/http/validate.js') as { validate: (schemas: Record<string, unknown>) => Handler };
const { z, bodyOf, queryOf, closedObject, worded, flag, wholeNumber, idList } = nodeRequire('../core/http/schemaParts.js') as typeof import('../core/http/schemaParts.js');

const MAX_ERASE_KEYS = 10_000;
const ID_TEXT = 'id is the app id.';
const SOURCE_TEXT = 'sourceId is the id of a source (a connector with a load block) of the app.';
const TABLE_TEXT = 'tableId is the id of a raw table of the app.';
export const idOf = (message: string) => worded(message).min(1, message).max(200, message);
const AppParams = closedObject({ id: idOf(ID_TEXT) }, 'An app address');
const SourceParams = closedObject({ id: idOf(ID_TEXT), sourceId: idOf(SOURCE_TEXT) }, 'A source address');
const TableParams = closedObject({ id: idOf(ID_TEXT), tableId: idOf(TABLE_TEXT) }, 'A table address');

export const NoBody = bodyOf({}, 'This request');
const RunsQuery = queryOf({
    sourceId: idOf(SOURCE_TEXT).optional(),
    limit: wholeNumber('limit is a whole number from 1 to 200.', { min: 1, max: 200 }).optional(),
}, 'The run log');
const ConfirmBody = bodyOf({ sourceIds: idList('sourceIds lists at most 100 source ids.', 100).optional() }, 'Confirming sources');
const PauseBody = bodyOf({ paused: flag('paused is true (pause the source) or false (resume it).') }, 'Pausing a source');
const KEYS_TEXT = `keys lists at most ${MAX_ERASE_KEYS} source keys, each at most 500 characters.`;
const SUBJECT_TEXT = 'subject is the value that identifies the person (an e-mail address, a customer number), at most 500 characters.';
/** Also the body of erasing from a removed raw table's restore point (studio/appDataRestore.mts). */
export const EraseBody = bodyOf({
    keys: z.array(worded(KEYS_TEXT).min(1, KEYS_TEXT).max(500, KEYS_TEXT), { error: KEYS_TEXT }).min(1, KEYS_TEXT).max(MAX_ERASE_KEYS, KEYS_TEXT).optional(),
    subject: worded(SUBJECT_TEXT).trim().min(1, SUBJECT_TEXT).max(500, SUBJECT_TEXT).optional(),
}, 'Erasing rows').refine((b) => (b.keys === undefined) !== (b.subject === undefined), { message: 'Send either keys or subject, not both.' });

const AiValuesBody = bodyOf({
    objectId: idOf('objectId is the id of a source or a raw table of the app.'),
    enabled: flag('enabled is true (the AI may read the values of its person columns) or false (only their profile).'),
}, 'The AI values switch');
const REASON_TEXT = 'reason says why the table of a source that was part of the published app goes, at most 500 characters.';
const RemoveBody = bodyOf({ reason: worded(REASON_TEXT).trim().max(500, REASON_TEXT).optional() }, 'Removing a source');
const NAME_TEXT = 'name is the name of the source, 1 to 200 characters.';
const EVERY_TEXT = 'everyMinutes is a whole number of minutes from 5 to 10080, or null to load only by hand.';
const FIELD_TEXT = 'fields lists { key, type } for columns of the raw table, at most 1000.';
const FORMATS_TEXT = 'formats names per column { date?: "dmy" | "mdy" | "ymd", decimal?: "," | "." }.';
const SUBJECT_FIELDS_TEXT = 'subjectFields lists at most 20 column keys the owner marks as personal.';
const SettingsBody = bodyOf({
    name: worded(NAME_TEXT).trim().min(1, NAME_TEXT).max(200, NAME_TEXT).optional(),
    everyMinutes: wholeNumber(EVERY_TEXT, { min: 5, max: 10080 }).nullable().optional(),
    fields: z.array(closedObject({ key: idOf(FIELD_TEXT), type: worded(FIELD_TEXT).min(1, FIELD_TEXT).max(20, FIELD_TEXT) }, 'A column'), { error: FIELD_TEXT }).max(1000, FIELD_TEXT).optional(),
    formats: z.record(z.string().max(200), closedObject({
        date: z.enum(['dmy', 'mdy', 'ymd'], { error: FORMATS_TEXT }).optional(),
        decimal: z.enum([',', '.'], { error: FORMATS_TEXT }).optional(),
    }, 'A column format'), { error: FORMATS_TEXT }).optional(),
    subjectFields: idList(SUBJECT_FIELDS_TEXT, 20).optional(),
}, 'The settings of a source');
const PLAN_TEXT ='step is "inspect" (read the first page), "trial" (map it onto the proposed raw table) or "save" (store the source as a draft).';
const SOURCE_ARGS_TEXT = 'source holds what app_upsert_source takes: { name?, kind, connection, table, load }.';
const PlanBody = bodyOf({
    step: z.enum(['inspect', 'trial', 'save'], { error: PLAN_TEXT }),
    source: z.record(z.string(), z.unknown(), { error: SOURCE_ARGS_TEXT }),
}, 'Planning a source');

type LimiterName = 'read' | 'run' | 'change' | 'erase' | 'declaration';
const LIMITS: Record<LimiterName, { env: string; fallback: number; name: string }> = {
    read: { env: 'STUDIO_WH_READ_RPM', fallback: 120, name: 'studio-wh-read' },
    run: { env: 'STUDIO_WH_RUN_RPM', fallback: 6, name: 'studio-wh-run' },
    change: { env: 'STUDIO_WH_CHANGE_RPM', fallback: 30, name: 'studio-wh-change' },
    erase: { env: 'STUDIO_WH_ERASE_RPM', fallback: 10, name: 'studio-wh-erase' },
    declaration: { env: 'STUDIO_WH_DECLARATION_RPM', fallback: 20, name: 'studio-wh-declaration' },
};
const limiters = new Map<LimiterName, Handler>();

/** One limiter per name for the process, keyed per user and app. */
export function limiterOf(name: LimiterName): Handler {
    let l = limiters.get(name);
    if (!l) {
        const { spendLimiter } = nodeRequire('../utils/perUserRateLimit') as { spendLimiter: (o: Record<string, unknown>) => Handler };
        const { actionRunKey } = nodeRequire('../appStudio/rateLimits.js') as { actionRunKey: (req: unknown) => string };
        l = spendLimiter({ ...LIMITS[name], keyFn: actionRunKey });
        limiters.set(name, l);
    }
    return l;
}

/** Sign-in, manage_apps and the route's limiter. */
function defaultGates(limiter: LimiterName): Handler[] {
    const { requireAuth } = nodeRequire('../auth/permissions.js') as { requireAuth: Handler };
    const { requireManageApps } = nodeRequire('./studioApps/access.js') as { requireManageApps: Handler };
    return [requireAuth, requireManageApps, limiterOf(limiter)];
}

export type WarehouseRouteDeps = {
    getApp: (id: string) => Promise<WhApp | null>;
    /** The integrations the person has connected and their actions that list rows (integrationChoices.mts). */
    integrations?: (req: Request) => Promise<IntegrationChoice[]>;
    service: Service;
    serviceDeps?: ServiceDeps;
    wizard?: Wizard;
    wizardDeps?: WizardDeps;
};

function defaultDeps(): WarehouseRouteDeps {
    return {
        getApp: async (id) => {
            const app = await (nodeRequire('../stores/studioAppStore.js') as { getStudioApp: (id: string) => Promise<WhApp | null> }).getStudioApp(id);
            return app ? { id: app.id, userId: app.userId, organizationId: app.organizationId ?? null, definition: app.definition ?? null } : null;
        },
        service: nodeRequire('../appStudio/warehouse/warehouseService.mts') as Service,
    };
}

/** The automation catalog's apps behind the runtime's own gate, as the wizard's integration choices. */
async function catalogIntegrations(req: Request): Promise<IntegrationChoice[]> {
    const catalog = nodeRequire('./automation/catalogApps.js') as {
        loadUserTools: (req: Request, userId: string) => Promise<{ userToolNames: Set<string> }>;
        buildApps: (o: { userToolNames: Set<string>; webpagesAvailable: boolean }) => CatalogApp[];
    };
    const { userToolNames } = await catalog.loadUserTools(req, userIdOf(req));
    const { integrationChoices } = nodeRequire('../appStudio/warehouse/integrationChoices.mts') as typeof import('../appStudio/warehouse/integrationChoices.mts');
    return integrationChoices(catalog.buildApps({ userToolNames, webpagesAvailable: false }), userToolNames);
}

const userIdOf = (req: Request): string => String((req.session as unknown as { user?: { id?: string } })?.user?.id || '');

/** A route on the owner's app: the 404 for anyone else, then the work. A thrown HttpError is answered by the terminal handler. */
function owned(deps: WarehouseRouteDeps, work: (app: WhApp, req: Request, res: Response) => Promise<void>) {
    return async (req: Request, res: Response): Promise<void> => {
        const app = await deps.getApp(String(req.params.id));
        if (!app || !app.userId || app.userId !== userIdOf(req)) { res.status(404).json({ error: 'App not found' }); return; }
        await work(app, req, res);
    };
}

/** The wizard's and the panel's reads (appStudio/warehouse/wizard.mts): person columns come as a profile. */
function wizardRoutes(app: import('express').Router, deps: WarehouseRouteDeps, gated: (l: LimiterName) => Handler[], json: Handler): void {
    const w = deps.wizard ?? (nodeRequire('../appStudio/warehouse/wizard.mts') as Wizard);
    const wd = deps.wizardDeps;
    app.get('/:id/warehouse/connections', ...gated('read'), validate({ params: AppParams }),
        owned(deps, async (a, _req, res) => { res.json(await w.wizardConnections(a, wd)); }));
    app.get('/:id/warehouse/integrations', ...gated('read'), validate({ params: AppParams }),
        owned(deps, async (_a, req, res) => { res.json({ integrations: await (deps.integrations ?? catalogIntegrations)(req) }); }));
    app.post('/:id/warehouse/sources/plan', ...gated('run'), json, validate({ params: AppParams, body: PlanBody }),
        owned(deps, async (a, req, res) => {
            const b = req.body as { step: 'inspect' | 'trial' | 'save'; source: Record<string, unknown> };
            res.json(await w.wizardPlan(a, b.source, b.step, wd));
        }));
    app.post('/:id/warehouse/sources/:sourceId/inspect', ...gated('run'), json, validate({ params: SourceParams, body: NoBody }),
        owned(deps, async (a, req, res) => { res.json(await w.wizardInspect(a, String(req.params.sourceId), wd)); }));
    app.post('/:id/warehouse/sources/:sourceId/trial', ...gated('run'), json, validate({ params: SourceParams, body: NoBody }),
        owned(deps, async (a, req, res) => { res.json(await w.wizardTrial(a, String(req.params.sourceId), wd)); }));
    app.post('/:id/warehouse/sources/:sourceId/settings', ...gated('change'), json, validate({ params: SourceParams, body: SettingsBody }),
        owned(deps, async (a, req, res) => { res.json(await w.wizardSettings(a, String(req.params.sourceId), req.body as import('../appStudio/warehouse/wizard.mts').SettingsInput, wd)); }));
    app.post('/:id/warehouse/sources/:sourceId/remove', ...gated('change'), json, validate({ params: SourceParams, body: RemoveBody }),
        owned(deps, async (a, req, res) => { res.json(await w.wizardRemove(a, String(req.params.sourceId), (req.body as { reason?: string }).reason, wd)); }));
    app.get('/:id/warehouse/ai-values', ...gated('read'), validate({ params: AppParams }),
        owned(deps, async (a, _req, res) => { res.json(await w.aiValuesOf(a, wd)); }));
    app.post('/:id/warehouse/ai-values', ...gated('change'), json, validate({ params: AppParams, body: AiValuesBody }),
        owned(deps, async (a, req, res) => {
            const b = req.body as { objectId: string; enabled: boolean };
            res.json(await w.setAiValues(a, b.objectId, b.enabled, wd));
        }));
}

/** The router, with its gates and work injectable for a test (`gates` stands for every route's). */
export function warehouseRouter({ deps = defaultDeps(), gates }: { deps?: WarehouseRouteDeps; gates?: Handler[] } = {}) {
    const app = express.Router();
    const gated = (limiter: LimiterName): Handler[] => gates ?? defaultGates(limiter);
    const s = deps.service;
    const sd = deps.serviceDeps;
    const json = express.json({ limit: '1mb' });

    app.get('/:id/warehouse', ...gated('read'), validate({ params: AppParams }),
        owned(deps, async (a, _req, res) => { res.json(await s.warehouseOverview(a, sd)); }));
    app.get('/:id/warehouse/runs', ...gated('read'), validate({ params: AppParams, query: RunsQuery }),
        owned(deps, async (a, req, res) => {
            const q = req.query as { sourceId?: string; limit?: number };
            res.json({ runs: await s.warehouseRuns(a, { sourceId: q.sourceId ?? null, limit: q.limit }, sd) });
        }));
    app.post('/:id/warehouse/sources/confirm', ...gated('change'), json, validate({ params: AppParams, body: ConfirmBody }),
        owned(deps, async (a, req, res) => { res.json(await s.confirmSources(a, (req.body as { sourceIds?: string[] }).sourceIds, sd)); }));
    app.post('/:id/warehouse/sources/:sourceId/run', ...gated('run'), json, validate({ params: SourceParams, body: NoBody }),
        owned(deps, async (a, req, res) => { res.status(202).json(await s.runSourceNow(a, String(req.params.sourceId), userIdOf(req), sd)); }));
    app.post('/:id/warehouse/sources/:sourceId/pause', ...gated('change'), json, validate({ params: SourceParams, body: PauseBody }),
        owned(deps, async (a, req, res) => { res.json(await s.pauseSource(a, String(req.params.sourceId), (req.body as { paused: boolean }).paused, sd)); }));
    app.post('/:id/warehouse/tables/:tableId/erase', ...gated('erase'), json, validate({ params: TableParams, body: EraseBody }),
        owned(deps, async (a, req, res) => { res.json(await s.eraseFromTable(a, String(req.params.tableId), req.body as { keys?: string[]; subject?: string }, userIdOf(req), sd)); }));
    wizardRoutes(app, deps, gated, json);
    return app;
}

export const studioWarehouseRouter = warehouseRouter();
