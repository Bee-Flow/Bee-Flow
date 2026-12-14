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
 *   POST /:id/warehouse/sources/:sourceId/file  { action, attachmentId, format, fileName, expectedVersion? }
 *        review a file against the current mapping or save the reviewed attachment for the next load
 *   POST /:id/warehouse/sources/:sourceId/settings { name?, everyMinutes?, fields?, formats?, subjectFields?, notPersonal? }
 *        200 the saved source: what the owner changes by hand in the source panel (wizard.mts wizardSettings)
 *   GET  /:id/warehouse/databases/connections   200 { connections }: the owner's saved database connections (id, label, engine, server, database; never a secret)
 *   POST /:id/warehouse/databases/test          Check catalogue access without saving. 200 { relations, limited }
 *   POST /:id/warehouse/databases/connections   { engine?, label?, host, port?, database, user, password, sslmode?, charset? }  201 the saved connection
 *        (a PostgreSQL or Firebird connection, sealed in the owner's connection vault; 422 connection_invalid)
 *   POST /:id/warehouse/databases/browse        { engine, connection?, schema?, relation? }  200 { relations } or, with a relation, { columns }:
 *        what a database source can read; the host is checked by the outbound guard; 422 source_read_failed
 *   POST /:id/warehouse/sources/:sourceId/inbox 200 { path, secret }: the address of a push source's inbox and a new secret,
 *        shown this once (the old secret stops working)
 *   GET  /:id/warehouse/ai-values               200 { objectIds }: the sources and raw tables whose person values the AI may read
 *   POST /:id/warehouse/ai-values               { objectId, enabled }  200 the same switch for one of them (audited)
 *        The wizard's reads answer 409 with the warehouse gate's code, 404 for an unknown source, and 422
 *        source_read_failed when the source refused, with `details.problem` (what went wrong, as above).
 *
 *   Model tables (appStudio/warehouse/modelTables.mts, modelAccess.mts):
 *   GET  /:id/warehouse/models                  200 { tables, rawTables, roles }: each model table with its steps, fields,
 *        recipe columns and their lineage, row count, the roles that read it and its last refresh
 *   POST /:id/warehouse/models                  { from, name? }  201 { tableId, jobId }: a model table with only
 *        `from` (a raw table as it is), queued for its first refresh; it starts with the owner
 *   POST /:id/warehouse/models/preview          { tableId?, steps, upTo? }  200 { columns, rows, errors, truncated }:
 *        the rows of a recipe up to a step, read as the owner (for the owner's eyes, not the AI's); nothing is saved
 *   POST /:id/warehouse/models/:tableId/checks  { action, check?, index?, expectedVersion }  200 { saved, failures? }
 *        review a quality rule or add, change or remove one for the next refresh
 *   POST /:id/warehouse/models/:tableId/recipe  { steps, keep?, confirm?, publish?, expectedVersion? }  200 { tableId, jobId }: new steps, queued for a
 *        refresh; 409 model_fields_in_use with `details.impact` when they drop or rename fields other parts use, until confirm;
 *        `publish`: the owner confirmed the summary of /compare, and the refresh it starts is not held for that change
 *   POST /:id/warehouse/models/:tableId/compare { steps }  200 { rowsLive, rowsNext, changed, added, removed, byGroup }: what
 *        publishing draft steps changes, read as the owner (counts only); nothing is saved
 *   POST /:id/warehouse/models/:tableId/held    { decision: "approve" | "reject" }  200 { decision, jobId }: rows a block
 *        check held back take the table's place (a queued swap) or go; 409 held_gone / refresh_busy
 *   POST /:id/warehouse/models/impact           { tableId, field?, to? }  200 { impact }: what a change breaks downstream
 *   GET  /:id/warehouse/graph                   200 { nodes, edges, screens }: the app's data as a list for the Map view
 *   POST /:id/warehouse/models/:tableId/refresh 202 { jobId, existing }: a refresh asked for by hand
 *   GET|POST /:id/warehouse/models/:tableId/speed  the Speed panel: routes/studioWarehouseSpeed.mts
 *   POST /:id/warehouse/models/:tableId/rebuild-preview|rebuild  rebuild a period: routes/studioWarehouseRebuild.mts
 *   POST /:id/warehouse/models/:tableId/link-check { field, toTable, toField }  200 { rows, matched, unmatched, empty,
 *        targetRows, duplicateKeys, oneToOne, tidy, sample, personal }: how well a column matches another table before
 *        a link is saved; unmatched values only when neither column holds a person's value (appStudio/warehouse/modelLinks.mts)
 *   POST /:id/warehouse/models/:tableId/link    { field, toTable, toField } | { field, remove: true }  200 { tableId, field, linked }:
 *        the field becomes a link to that table (or a plain column again); audited
 *   POST /:id/warehouse/models/:tableId/access  { roles, rowFilters?, fieldRead?, confirmed: true, goLiveAcks? }  200 { tableId, roles }:
 *        the owner gives roles access after the panel's confirmation; audited. On a published app the
 *        check of the live app may answer 409 golive.needs_ack (what to acknowledge in `details`), as
 *        every model save does; the panel asks and sends goLiveAcks. The only way a model
 *        table's access changes (any other save that changes it answers 409 model_access_confirm)
 *        All of them answer 409 with the warehouse gate's code when the warehouse is not available.
 *
 * The app routes are the owner's only, like the derive routes: a load runs as the owner with the
 * owner's connection, and an erase deletes the owner's rows. Anyone else gets the uniform 404, so
 * ownership cannot be probed; manage_apps is asked as for every authoring route. Each route has a
 * named limiter (STUDIO_WH_*_RPM).
 */

import * as schema from './studioWarehouseSchemas.mts';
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

export { idOf, AppParams, NoBody, EraseBody, ModelParams, steps } from './studioWarehouseSchemas.mts';

export type LimiterName = 'read' | 'check' | 'catalog' | 'wizard' | 'run' | 'change' | 'erase' | 'declaration' | 'view_as';
const LIMITS: Record<LimiterName, { env: string; fallback: number; name: string }> = {
    read: { env: 'STUDIO_WH_READ_RPM', fallback: 120, name: 'studio-wh-read' },
    // Browsing relations must not consume the six loads available in the same minute.
    check: { env: 'STUDIO_WH_DB_CHECK_RPM', fallback: 4, name: 'studio-wh-db-check' },
    catalog: { env: 'STUDIO_WH_DB_CATALOG_RPM', fallback: 18, name: 'studio-wh-catalog' },
    // The source wizard makes three round trips per table (inspect, trial and save).
    wizard: { env: 'STUDIO_WH_WIZARD_RPM', fallback: 18, name: 'studio-wh-wizard' },
    run: { env: 'STUDIO_WH_RUN_RPM', fallback: 6, name: 'studio-wh-run' },
    change: { env: 'STUDIO_WH_CHANGE_RPM', fallback: 30, name: 'studio-wh-change' },
    erase: { env: 'STUDIO_WH_ERASE_RPM', fallback: 10, name: 'studio-wh-erase' },
    declaration: { env: 'STUDIO_WH_DECLARATION_RPM', fallback: 20, name: 'studio-wh-declaration' },
    // View as counts the rows of every table twice per call (privacy/accessView.mts).
    view_as: { env: 'STUDIO_WH_VIEW_AS_RPM', fallback: 20, name: 'studio-wh-view-as' },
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
export function defaultGates(limiter: LimiterName): Handler[] {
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
    databaseDeps?: import('../appStudio/warehouse/databaseApi.mts').DatabaseApiDeps;
    models?: Models;
    modelDeps?: import('../appStudio/warehouse/modelTables.mts').ModelDeps;
    modelAccess?: ModelAccess;
    accessDeps?: import('../appStudio/warehouse/modelAccess.mts').AccessDeps;
};

export function defaultDeps(): WarehouseRouteDeps {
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

export const userIdOf = (req: Request): string => String((req.session as unknown as { user?: { id?: string } })?.user?.id || '');

/** A route on the owner's app: the 404 for anyone else, then the work. A thrown HttpError is answered by the terminal handler. */
export function owned(deps: WarehouseRouteDeps, work: (app: WhApp, req: Request, res: Response) => Promise<void>) {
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
    const db = nodeRequire('../appStudio/warehouse/databaseApi.mts') as typeof import('../appStudio/warehouse/databaseApi.mts');
    const dbd = deps.databaseDeps;
    app.get('/:id/warehouse/connections', ...gated('read'), validate({ params: schema.AppParams }),
        owned(deps, async (a, _req, res) => { res.json(await w.wizardConnections(a, wd)); }));
    app.get('/:id/warehouse/integrations', ...gated('read'), validate({ params: schema.AppParams }),
        owned(deps, async (_a, req, res) => { res.json({ integrations: await (deps.integrations ?? catalogIntegrations)(req) }); }));
    app.post('/:id/warehouse/sources/plan', ...gated('wizard'), json, validate({ params: schema.AppParams, body: schema.PlanBody }),
        owned(deps, async (a, req, res) => {
            const b = req.body as { step: 'inspect' | 'trial' | 'save'; source: Record<string, unknown> };
            res.json(await w.wizardPlan(a, b.source, b.step, wd));
        }));
    app.post('/:id/warehouse/sources/:sourceId/inspect', ...gated('run'), json, validate({ params: schema.SourceParams, body: schema.NoBody }),
        owned(deps, async (a, req, res) => { res.json(await w.wizardInspect(a, String(req.params.sourceId), wd)); }));
    app.post('/:id/warehouse/sources/:sourceId/trial', ...gated('run'), json, validate({ params: schema.SourceParams, body: schema.NoBody }),
        owned(deps, async (a, req, res) => { res.json(await w.wizardTrial(a, String(req.params.sourceId), wd)); }));
    app.post('/:id/warehouse/sources/:sourceId/file', ...gated('change'), json, validate({ params: schema.SourceParams, body: schema.FileUpdateBody }),
        owned(deps, async (a, req, res) => {
            const files = nodeRequire('../appStudio/warehouse/fileUpdate.mts') as typeof import('../appStudio/warehouse/fileUpdate.mts');
            res.json(await files.updateSourceFile(a, String(req.params.sourceId), req.body, wd));
        }));
    app.post('/:id/warehouse/sources/:sourceId/settings', ...gated('change'), json, validate({ params: schema.SourceParams, body: schema.SettingsBody }),
        owned(deps, async (a, req, res) => { res.json(await w.wizardSettings(a, String(req.params.sourceId), req.body as import('../appStudio/warehouse/wizard.mts').SettingsInput, wd)); }));
    app.post('/:id/warehouse/sources/:sourceId/remove', ...gated('change'), json, validate({ params: schema.SourceParams, body: schema.RemoveBody }),
        owned(deps, async (a, req, res) => { res.json(await w.wizardRemove(a, String(req.params.sourceId), (req.body as { reason?: string }).reason, wd)); }));
    app.get('/:id/warehouse/databases/connections', ...gated('read'), validate({ params: schema.AppParams }),
        owned(deps, async (a, _req, res) => { res.json(await db.databaseConnections(a, dbd)); }));
    app.post('/:id/warehouse/databases/test', ...gated('check'), json, validate({ params: schema.AppParams, body: schema.ConnectionBody }),
        owned(deps, async (a, req, res) => { res.json(await db.checkDatabaseConnection(a, req.body, dbd)); }));
    app.post('/:id/warehouse/databases/connections', ...gated('change'), json, validate({ params: schema.AppParams, body: schema.ConnectionBody }),
        owned(deps, async (a, req, res) => { res.status(201).json(await db.saveDatabaseConnection(a, req.body, dbd)); }));
    app.post('/:id/warehouse/databases/browse', ...gated('catalog'), json, validate({ params: schema.AppParams, body: schema.BrowseBody }),
        owned(deps, async (a, req, res) => { res.json(await db.browseSource(a, req.body as import('../appStudio/warehouse/databaseConnections.mts').BrowseInput, dbd)); }));
    app.post('/:id/warehouse/sources/:sourceId/inbox', ...gated('change'), json, validate({ params: schema.SourceParams, body: schema.NoBody }),
        owned(deps, async (a, req, res) => { res.json(await db.makeInbox(a, String(req.params.sourceId), dbd)); }));
    app.get('/:id/warehouse/ai-values', ...gated('read'), validate({ params: schema.AppParams }),
        owned(deps, async (a, _req, res) => { res.json(await w.aiValuesOf(a, wd)); }));
    app.post('/:id/warehouse/ai-values', ...gated('change'), json, validate({ params: schema.AppParams, body: schema.AiValuesBody }),
        owned(deps, async (a, req, res) => {
            const b = req.body as { objectId: string; enabled: boolean };
            res.json(await w.setAiValues(a, b.objectId, b.enabled, wd));
        }));
}

type Models = typeof import('../appStudio/warehouse/modelTables.mts');
type ModelAccess = typeof import('../appStudio/warehouse/modelAccess.mts');

/** The model table routes (see the header). */
function modelRoutes(app: import('express').Router, deps: WarehouseRouteDeps, gated: (l: LimiterName) => Handler[], json: Handler): void {
    const m = deps.models ?? (nodeRequire('../appStudio/warehouse/modelTables.mts') as Models);
    const acc = deps.modelAccess ?? (nodeRequire('../appStudio/warehouse/modelAccess.mts') as ModelAccess);
    const md = deps.modelDeps;
    app.get('/:id/warehouse/models', ...gated('read'), validate({ params: schema.AppParams }),
        owned(deps, async (a, _req, res) => { res.json(await m.modelTablesView(a, md)); }));
    app.post('/:id/warehouse/models', ...gated('change'), json, validate({ params: schema.AppParams, body: schema.CreateModelBody }),
        owned(deps, async (a, req, res) => { res.status(201).json(await m.createModelTable(a, req.body as { from: string; name?: string }, userIdOf(req), md)); }));
    // A preview is a read: it follows every step the owner clicks, so it has the read limiter.
    app.post('/:id/warehouse/models/preview', ...gated('read'), json, validate({ params: schema.AppParams, body: schema.PreviewBody }),
        owned(deps, async (a, req, res) => { res.json(await m.previewRecipe(a, req.body as { tableId?: string; steps: unknown[]; upTo?: number }, md)); }));
    app.post('/:id/warehouse/models/:tableId/checks', ...gated('change'), json, validate({ params: schema.ModelParams, body: schema.CheckBody }),
        owned(deps, async (a, req, res) => {
            const checks = nodeRequire('../appStudio/warehouse/modelCheckEditor.mts') as typeof import('../appStudio/warehouse/modelCheckEditor.mts');
            res.json(await checks.editModelCheck(a, String(req.params.tableId), req.body, md));
        }));
    app.post('/:id/warehouse/models/:tableId/recipe', ...gated('change'), json, validate({ params: schema.ModelParams, body: schema.RecipeBody }),
        owned(deps, async (a, req, res) => { res.json(await m.setModelRecipe(a, String(req.params.tableId), req.body, userIdOf(req), md)); }));
    // A read like the preview: it counts the draft next to the live table.
    app.post('/:id/warehouse/models/:tableId/compare', ...gated('read'), json, validate({ params: schema.ModelParams, body: schema.CompareBody }),
        owned(deps, async (a, req, res) => {
            const pub = nodeRequire('../appStudio/warehouse/recipePublish.mts') as typeof import('../appStudio/warehouse/recipePublish.mts');
            res.json(await pub.compareModelRecipe(a, String(req.params.tableId), req.body as { steps: unknown[] }, md));
        }));
    app.post('/:id/warehouse/models/:tableId/held', ...gated('change'), json, validate({ params: schema.ModelParams, body: schema.HeldBody }),
        owned(deps, async (a, req, res) => { res.json(await m.decideHeld(a, String(req.params.tableId), (req.body as { decision: 'approve' | 'reject' }).decision, userIdOf(req), md)); }));
    app.post('/:id/warehouse/models/impact', ...gated('read'), json, validate({ params: schema.AppParams, body: schema.ImpactBody }),
        owned(deps, async (a, req, res) => { res.json(await m.modelImpact(a, req.body as { tableId: string; field?: string; to?: string }, md)); }));
    app.get('/:id/warehouse/graph', ...gated('read'), validate({ params: schema.AppParams }),
        owned(deps, async (a, _req, res) => { res.json(await m.modelGraphView(a, md)); }));
    const links = (): typeof import('../appStudio/warehouse/modelLinks.mts') => nodeRequire('../appStudio/warehouse/modelLinks.mts') as typeof import('../appStudio/warehouse/modelLinks.mts');
    app.post('/:id/warehouse/models/:tableId/link-check', ...gated('read'), json, validate({ params: schema.ModelParams, body: schema.LinkCheckBody }),
        owned(deps, async (a, req, res) => { res.json(await links().checkLink(a, String(req.params.tableId), req.body as import('../appStudio/warehouse/modelLinks.mts').LinkInput, md)); }));
    app.post('/:id/warehouse/models/:tableId/link', ...gated('change'), json, validate({ params: schema.ModelParams, body: schema.LinkBody }),
        owned(deps, async (a, req, res) => { res.json(await links().saveLink(a, String(req.params.tableId), req.body as import('../appStudio/warehouse/modelLinks.mts').SaveLinkInput, userIdOf(req), md)); }));
    app.post('/:id/warehouse/models/:tableId/refresh', ...gated('run'), json, validate({ params: schema.ModelParams, body: schema.NoBody }),
        owned(deps, async (a, req, res) => { res.status(202).json(await m.refreshModelNow(a, String(req.params.tableId), userIdOf(req), md)); }));
    app.post('/:id/warehouse/models/:tableId/access', ...gated('change'), json, validate({ params: schema.ModelParams, body: schema.AccessBody }),
        owned(deps, async (a, req, res) => { res.json(await acc.setModelAccess(a, String(req.params.tableId), req.body as import('../appStudio/warehouse/modelAccess.mts').ModelAccessInput, userIdOf(req), deps.accessDeps)); }));
}

/** The router, with its gates and work injectable for a test (`gates` stands for every route's). */
export function warehouseRouter({ deps = defaultDeps(), gates }: { deps?: WarehouseRouteDeps; gates?: Handler[] } = {}) {
    const app = express.Router();
    const gated = (limiter: LimiterName): Handler[] => gates ?? defaultGates(limiter);
    const s = deps.service;
    const sd = deps.serviceDeps;
    const json = express.json({ limit: '1mb' });

    app.get('/:id/warehouse', ...gated('read'), validate({ params: schema.AppParams }),
        owned(deps, async (a, _req, res) => { res.json(await s.warehouseOverview(a, sd)); }));
    app.get('/:id/warehouse/runs', ...gated('read'), validate({ params: schema.AppParams, query: schema.RunsQuery }),
        owned(deps, async (a, req, res) => {
            const q = req.query as { sourceId?: string; limit?: number };
            res.json({ runs: await s.warehouseRuns(a, { sourceId: q.sourceId ?? null, limit: q.limit }, sd) });
        }));
    app.post('/:id/warehouse/sources/confirm', ...gated('change'), json, validate({ params: schema.AppParams, body: schema.ConfirmBody }),
        owned(deps, async (a, req, res) => { res.json(await s.confirmSources(a, (req.body as { sourceIds?: string[] }).sourceIds, sd)); }));
    app.post('/:id/warehouse/sources/:sourceId/run', ...gated('run'), json, validate({ params: schema.SourceParams, body: schema.NoBody }),
        owned(deps, async (a, req, res) => { res.status(202).json(await s.runSourceNow(a, String(req.params.sourceId), userIdOf(req), sd)); }));
    app.post('/:id/warehouse/sources/:sourceId/pause', ...gated('change'), json, validate({ params: schema.SourceParams, body: schema.PauseBody }),
        owned(deps, async (a, req, res) => { res.json(await s.pauseSource(a, String(req.params.sourceId), (req.body as { paused: boolean }).paused, sd)); }));
    app.post('/:id/warehouse/tables/:tableId/erase', ...gated('erase'), json, validate({ params: schema.TableParams, body: schema.EraseBody }),
        owned(deps, async (a, req, res) => { res.json(await s.eraseFromTable(a, String(req.params.tableId), req.body as { keys?: string[]; subject?: string }, userIdOf(req), sd)); }));
    wizardRoutes(app, deps, gated, json);
    modelRoutes(app, deps, gated, json);
    return app;
}

export const studioWarehouseRouter = warehouseRouter();
