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
 *   POST /:id/warehouse/databases/connections   { label?, host, port?, database, user, password, sslmode? }  201 the saved connection
 *        (a PostgreSQL connection, sealed in the owner's connection vault; 422 connection_invalid)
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
export const AppParams = closedObject({ id: idOf(ID_TEXT) }, 'An app address');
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
const EVERY_TEXT = 'everyMinutes is a whole number of minutes from 1 to 10080, or null to load only by hand.';
const FRESH_TEXT = 'freshnessMinutes is a whole number of minutes from 1 to 525600, or null for no goal.';
const FIELD_TEXT = 'fields lists { key, type } for columns of the raw table, at most 1000.';
const FORMATS_TEXT = 'formats names per column { date?: "dmy" | "mdy" | "ymd", decimal?: "," | "." }.';
const SUBJECT_FIELDS_TEXT = 'subjectFields lists at most 20 column keys the owner marks as personal.';
const NOT_PERSONAL_TEXT = 'notPersonal lists at most 200 column keys the owner decided hold no personal data.';
const FILE_NAME = 'fileName is the name of the uploaded file, at most 255 characters.';
const FILE_FORMAT = 'format names the file format.';
const FileUpdateBody = bodyOf({
    action: z.enum(['review', 'save']),
    attachmentId: idOf('attachmentId identifies a file of this app.').max(100),
    format: z.enum(['csv', 'xlsx', 'xls', 'ods', 'json'], { error: FILE_FORMAT }),
    fileName: worded(FILE_NAME).trim().min(1, FILE_NAME).max(255, FILE_NAME),
    expectedVersion: wholeNumber('expectedVersion is the version that was reviewed.', { min: 0 }).optional(),
}, 'A new file for a source');
const SettingsBody = bodyOf({
    name: worded(NAME_TEXT).trim().min(1, NAME_TEXT).max(200, NAME_TEXT).optional(),
    everyMinutes: wholeNumber(EVERY_TEXT, { min: 1, max: 10080 }).nullable().optional(),
    freshnessMinutes: wholeNumber(FRESH_TEXT, { min: 1, max: 525_600 }).nullable().optional(),
    fields: z.array(closedObject({ key: idOf(FIELD_TEXT), type: worded(FIELD_TEXT).min(1, FIELD_TEXT).max(20, FIELD_TEXT) }, 'A column'), { error: FIELD_TEXT }).max(1000, FIELD_TEXT).optional(),
    formats: z.record(z.string().max(200), closedObject({
        date: z.enum(['dmy', 'mdy', 'ymd'], { error: FORMATS_TEXT }).optional(),
        decimal: z.enum([',', '.'], { error: FORMATS_TEXT }).optional(),
    }, 'A column format'), { error: FORMATS_TEXT }).optional(),
    subjectFields: idList(SUBJECT_FIELDS_TEXT, 20).optional(),
    notPersonal: idList(NOT_PERSONAL_TEXT, 200).optional(),
}, 'The settings of a source');
const CONN_TEXT = 'A database connection is { label?, host, port?, database, user, password, sslmode? }, each a short text.';
const connText = (max: number) => worded(CONN_TEXT).max(max, CONN_TEXT);
const ConnectionBody = bodyOf({
    label: connText(100).optional(), host: connText(253).min(1, CONN_TEXT), port: wholeNumber('port is a number from 1 to 65535.', { min: 1, max: 65535 }).optional(),
    database: connText(128).min(1, CONN_TEXT), user: connText(128).min(1, CONN_TEXT), password: z.string({ error: CONN_TEXT }).min(1, CONN_TEXT).max(255, CONN_TEXT),
    sslmode: z.enum(['disable', 'require', 'verify-full'], { error: 'sslmode is disable, require or verify-full.' }).optional(),
}, 'A database connection');
const BROWSE_TEXT = 'browse takes { engine: "postgres" | "firebird", connection?, schema?, relation? }.';
const BrowseBody = bodyOf({
    engine: z.enum(['postgres', 'firebird'], { error: BROWSE_TEXT }), connection: worded(BROWSE_TEXT).max(100, BROWSE_TEXT).optional(),
    schema: worded(BROWSE_TEXT).max(128, BROWSE_TEXT).optional(), relation: worded(BROWSE_TEXT).max(128, BROWSE_TEXT).optional(),
}, 'Browsing a database');
const PLAN_TEXT ='step is "inspect" (read the first page), "trial" (map it onto the proposed raw table) or "save" (store the source as a draft).';
const SOURCE_ARGS_TEXT = 'source holds what app_upsert_source takes: { name?, kind, connection, table, load }.';
const PlanBody = bodyOf({
    step: z.enum(['inspect', 'trial', 'save'], { error: PLAN_TEXT }),
    source: z.record(z.string(), z.unknown(), { error: SOURCE_ARGS_TEXT }),
}, 'Planning a source');

const MODEL_TEXT = 'tableId is the id of a model table of the app.';
export const ModelParams = closedObject({ id: idOf(ID_TEXT), tableId: idOf(MODEL_TEXT) }, 'A model table address');
const FROM_TEXT = 'from is the id of a raw table of the app.';
const MODEL_NAME_TEXT = 'name is the name of the model table, 1 to 120 characters.';
const CreateModelBody = bodyOf({
    from: idOf(FROM_TEXT),
    name: worded(MODEL_NAME_TEXT).trim().min(1, MODEL_NAME_TEXT).max(120, MODEL_NAME_TEXT).optional(),
}, 'A new model table');
const STEPS_TEXT = 'steps lists the steps of the recipe, 1 to 100, each an object with one key: its kind.';
export const steps = z.array(z.record(z.string().max(40), z.unknown(), { error: STEPS_TEXT }), { error: STEPS_TEXT }).min(1, STEPS_TEXT).max(100, STEPS_TEXT);
const KEEP_TEXT = 'keep lists the columns of the recipe the model table keeps, at most 400.';
const RECIPE_CONFIRM_TEXT = 'confirm is true when the owner saw what dropping or renaming fields breaks and saves anyway.';
const RECIPE_PUBLISH_TEXT = 'publish is true when the owner saw the summary of what the steps change and publishes them.';
const MODEL_VERSION = wholeNumber('expectedVersion identifies the model as it was reviewed.', { min: 0 });
const CHECK_COLUMN = idOf('A column of the model table.');
const CheckBody = bodyOf({
    action: z.enum(['review', 'add', 'edit', 'remove']),
    expectedVersion: MODEL_VERSION,
    index: wholeNumber('index identifies the rule to edit or remove.', { min: 0, max: 49 }).optional(),
    check: closedObject({
        kind: z.enum(['not_null', 'unique', 'allowed_values', 'row_count', 'expression', 'relationship']),
        severity: z.enum(['warn', 'block']),
        name: z.string().trim().min(1).max(120).optional(),
        field: CHECK_COLUMN.optional(),
        fields: z.array(CHECK_COLUMN).min(1).max(8).optional(),
        values: z.array(z.union([z.string().max(500), z.number(), z.boolean()])).min(1).max(100).optional(),
        min: z.number().int().nonnegative().optional(),
        max: z.number().int().nonnegative().optional(),
        expr: z.string().trim().min(1).max(4000).optional(),
        table: idOf('The linked table.').optional(),
        toField: CHECK_COLUMN.optional(),
    }, 'A model table check').optional(),
}, 'A change to the quality checks');
const RecipeBody = bodyOf({ steps, expectedVersion: MODEL_VERSION.optional(), keep: idList(KEEP_TEXT, 400).optional(), confirm: flag(RECIPE_CONFIRM_TEXT).optional(), publish: flag(RECIPE_PUBLISH_TEXT).optional() }, 'The recipe of a model table');
const CompareBody = bodyOf({ steps }, 'Draft steps of a model table');
const HELD_TEXT = 'decision is "approve" (the held rows take the table\'s place) or "reject" (they go).';
const HeldBody = bodyOf({ decision: z.enum(['approve', 'reject'], { error: HELD_TEXT }) }, 'Held rows of a model table');
const IMPACT_TABLE_TEXT = 'tableId is the id of a table of the app.';
const IMPACT_FIELD_TEXT = 'field is the key of a field of that table (without it: the whole table).';
const IMPACT_TO_TEXT = 'to is the new key of the field when it is renamed (without it: the field goes).';
const ImpactBody = bodyOf({
    tableId: idOf(IMPACT_TABLE_TEXT),
    field: idOf(IMPACT_FIELD_TEXT).optional(),
    to: idOf(IMPACT_TO_TEXT).optional(),
}, 'What a change breaks');
const LINK_TEXT = 'A link names field (a column of this model table), toTable (the id of a table of the app) and toField (its column).';
const LinkCheckBody = bodyOf({ field: idOf(LINK_TEXT), toTable: idOf(LINK_TEXT), toField: idOf(LINK_TEXT) }, 'A link to check');
const LinkBody = bodyOf({ field: idOf(LINK_TEXT), toTable: idOf(LINK_TEXT).optional(), toField: idOf(LINK_TEXT).optional(), remove: flag('remove is true to take the link away.').optional() }, 'A link of a model table');
const UPTO_TEXT = 'upTo is the number of the step (from 0) the rows are shown after.';
const PreviewBody = bodyOf({ tableId: idOf(MODEL_TEXT).optional(), steps, upTo: wholeNumber(UPTO_TEXT, { min: 0, max: 99 }).optional() }, 'A preview of a recipe');
const ROLES_TEXT = 'roles lists the app roles that read the model table, at most 50.';
const RULE_TEXT = 'rowFilters gives a row rule per role, each at most 2000 characters.';
const FIELD_READ_TEXT = 'fieldRead names per field the roles that still read it, or null for every role that reads the table.';
const CONFIRM_TEXT = 'confirmed is true: the owner confirmed who gets to read this table.';
const ACKS_TEXT = 'goLiveAcks lists what the owner acknowledged of the check of the live app, at most 1000 items of at most 300 characters.';
const AccessBody = bodyOf({
    roles: idList(ROLES_TEXT, 50),
    rowFilters: z.record(z.string().max(100), worded(RULE_TEXT).max(2000, RULE_TEXT), { error: RULE_TEXT }).optional(),
    fieldRead: z.record(z.string().max(100), idList(FIELD_READ_TEXT, 50).nullable(), { error: FIELD_READ_TEXT }).optional(),
    confirmed: z.literal(true, { error: CONFIRM_TEXT }),
    goLiveAcks: z.array(worded(ACKS_TEXT).max(300, ACKS_TEXT), { error: ACKS_TEXT }).max(1000, ACKS_TEXT).optional(),
}, 'Who reads a model table');

export type LimiterName = 'read' | 'run' | 'change' | 'erase' | 'declaration' | 'view_as';
const LIMITS: Record<LimiterName, { env: string; fallback: number; name: string }> = {
    read: { env: 'STUDIO_WH_READ_RPM', fallback: 120, name: 'studio-wh-read' },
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
    app.post('/:id/warehouse/sources/:sourceId/file', ...gated('change'), json, validate({ params: SourceParams, body: FileUpdateBody }),
        owned(deps, async (a, req, res) => {
            const files = nodeRequire('../appStudio/warehouse/fileUpdate.mts') as typeof import('../appStudio/warehouse/fileUpdate.mts');
            res.json(await files.updateSourceFile(a, String(req.params.sourceId), req.body, wd));
        }));
    app.post('/:id/warehouse/sources/:sourceId/settings', ...gated('change'), json, validate({ params: SourceParams, body: SettingsBody }),
        owned(deps, async (a, req, res) => { res.json(await w.wizardSettings(a, String(req.params.sourceId), req.body as import('../appStudio/warehouse/wizard.mts').SettingsInput, wd)); }));
    app.post('/:id/warehouse/sources/:sourceId/remove', ...gated('change'), json, validate({ params: SourceParams, body: RemoveBody }),
        owned(deps, async (a, req, res) => { res.json(await w.wizardRemove(a, String(req.params.sourceId), (req.body as { reason?: string }).reason, wd)); }));
    app.get('/:id/warehouse/databases/connections', ...gated('read'), validate({ params: AppParams }),
        owned(deps, async (a, _req, res) => { res.json(await db.databaseConnections(a, dbd)); }));
    app.post('/:id/warehouse/databases/connections', ...gated('change'), json, validate({ params: AppParams, body: ConnectionBody }),
        owned(deps, async (a, req, res) => { res.status(201).json(await db.saveDatabaseConnection(a, req.body as Record<string, unknown>, dbd)); }));
    app.post('/:id/warehouse/databases/browse', ...gated('run'), json, validate({ params: AppParams, body: BrowseBody }),
        owned(deps, async (a, req, res) => { res.json(await db.browseSource(a, req.body as import('../appStudio/warehouse/databaseConnections.mts').BrowseInput, dbd)); }));
    app.post('/:id/warehouse/sources/:sourceId/inbox', ...gated('change'), json, validate({ params: SourceParams, body: NoBody }),
        owned(deps, async (a, req, res) => { res.json(await db.makeInbox(a, String(req.params.sourceId), dbd)); }));
    app.get('/:id/warehouse/ai-values', ...gated('read'), validate({ params: AppParams }),
        owned(deps, async (a, _req, res) => { res.json(await w.aiValuesOf(a, wd)); }));
    app.post('/:id/warehouse/ai-values', ...gated('change'), json, validate({ params: AppParams, body: AiValuesBody }),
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
    app.get('/:id/warehouse/models', ...gated('read'), validate({ params: AppParams }),
        owned(deps, async (a, _req, res) => { res.json(await m.modelTablesView(a, md)); }));
    app.post('/:id/warehouse/models', ...gated('change'), json, validate({ params: AppParams, body: CreateModelBody }),
        owned(deps, async (a, req, res) => { res.status(201).json(await m.createModelTable(a, req.body as { from: string; name?: string }, userIdOf(req), md)); }));
    // A preview is a read: it follows every step the owner clicks, so it has the read limiter.
    app.post('/:id/warehouse/models/preview', ...gated('read'), json, validate({ params: AppParams, body: PreviewBody }),
        owned(deps, async (a, req, res) => { res.json(await m.previewRecipe(a, req.body as { tableId?: string; steps: unknown[]; upTo?: number }, md)); }));
    app.post('/:id/warehouse/models/:tableId/checks', ...gated('change'), json, validate({ params: ModelParams, body: CheckBody }),
        owned(deps, async (a, req, res) => {
            const checks = nodeRequire('../appStudio/warehouse/modelCheckEditor.mts') as typeof import('../appStudio/warehouse/modelCheckEditor.mts');
            res.json(await checks.editModelCheck(a, String(req.params.tableId), req.body, md));
        }));
    app.post('/:id/warehouse/models/:tableId/recipe', ...gated('change'), json, validate({ params: ModelParams, body: RecipeBody }),
        owned(deps, async (a, req, res) => { res.json(await m.setModelRecipe(a, String(req.params.tableId), req.body, userIdOf(req), md)); }));
    // A read like the preview: it counts the draft next to the live table.
    app.post('/:id/warehouse/models/:tableId/compare', ...gated('read'), json, validate({ params: ModelParams, body: CompareBody }),
        owned(deps, async (a, req, res) => {
            const pub = nodeRequire('../appStudio/warehouse/recipePublish.mts') as typeof import('../appStudio/warehouse/recipePublish.mts');
            res.json(await pub.compareModelRecipe(a, String(req.params.tableId), req.body as { steps: unknown[] }, md));
        }));
    app.post('/:id/warehouse/models/:tableId/held', ...gated('change'), json, validate({ params: ModelParams, body: HeldBody }),
        owned(deps, async (a, req, res) => { res.json(await m.decideHeld(a, String(req.params.tableId), (req.body as { decision: 'approve' | 'reject' }).decision, userIdOf(req), md)); }));
    app.post('/:id/warehouse/models/impact', ...gated('read'), json, validate({ params: AppParams, body: ImpactBody }),
        owned(deps, async (a, req, res) => { res.json(await m.modelImpact(a, req.body as { tableId: string; field?: string; to?: string }, md)); }));
    app.get('/:id/warehouse/graph', ...gated('read'), validate({ params: AppParams }),
        owned(deps, async (a, _req, res) => { res.json(await m.modelGraphView(a, md)); }));
    const links = (): typeof import('../appStudio/warehouse/modelLinks.mts') => nodeRequire('../appStudio/warehouse/modelLinks.mts') as typeof import('../appStudio/warehouse/modelLinks.mts');
    app.post('/:id/warehouse/models/:tableId/link-check', ...gated('read'), json, validate({ params: ModelParams, body: LinkCheckBody }),
        owned(deps, async (a, req, res) => { res.json(await links().checkLink(a, String(req.params.tableId), req.body as import('../appStudio/warehouse/modelLinks.mts').LinkInput, md)); }));
    app.post('/:id/warehouse/models/:tableId/link', ...gated('change'), json, validate({ params: ModelParams, body: LinkBody }),
        owned(deps, async (a, req, res) => { res.json(await links().saveLink(a, String(req.params.tableId), req.body as import('../appStudio/warehouse/modelLinks.mts').SaveLinkInput, userIdOf(req), md)); }));
    app.post('/:id/warehouse/models/:tableId/refresh', ...gated('run'), json, validate({ params: ModelParams, body: NoBody }),
        owned(deps, async (a, req, res) => { res.status(202).json(await m.refreshModelNow(a, String(req.params.tableId), userIdOf(req), md)); }));
    app.post('/:id/warehouse/models/:tableId/access', ...gated('change'), json, validate({ params: ModelParams, body: AccessBody }),
        owned(deps, async (a, req, res) => { res.json(await acc.setModelAccess(a, String(req.params.tableId), req.body as import('../appStudio/warehouse/modelAccess.mts').ModelAccessInput, userIdOf(req), deps.accessDeps)); }));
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
    modelRoutes(app, deps, gated, json);
    return app;
}

export const studioWarehouseRouter = warehouseRouter();
