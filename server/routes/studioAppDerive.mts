/**
 * App Studio: the derive rules of an app table (rules that fill fields of a row from its other
 * fields, appStudio/derive/). Mounted at /api/studio-apps next to the data routers (index.js).
 *
 *   POST /:id/data/tables/:tableId/derive/run      { dryRun?, sample?, rules?, fields? }
 *        dryRun: 200 { dryRun: true, rows, wouldChange, sample: [{ id, before, after }], errors, total, detailsWouldChange }
 *        With `rules` (dry run only, else 400 rules_need_dry_run) the rules are unsaved ones for fields
 *        of the row instead of the table's own, and `fields` the draft fields they fill (the split
 *        wizard's "fills N of M rows" before anything is saved; deriveTry.mts dryRunRules).
 *        else:   202 { jobId, status: 'running' }; 409 derive_busy while a run for the table goes on
 *   GET  /:id/data/tables/:tableId/derive/run      { job: null | { jobId, status, rows, done, changed, errors, startedAt, endedAt, error?, failedStep? },
 *                                                    pending: { rulesChanged, stale } }
 *        `pending` says the stored rows may not hold what the rules make of them: no finished run
 *        used the rules as saved now (also when none ran yet), or a write could not derive its
 *        rows and the stale pass has not caught up (deriveBackfill.mts backfillPending).
 *   POST /:id/data/tables/:tableId/derive/try      { rules, rows?, sample?, fields?, destination? }
 *        200 { rows: [{ input, output, errors }], fill: { <target>: 0..1 } }
 *        `fields` are fields the designer has not saved yet, which the rules may fill; no rules
 *        (and no rows) gives the stored rows themselves, every stored field. `destination`
 *        { kind: 'details', table, link } tries rules for a details table (deriveTry.mts).
 *   POST /:id/data/tables/:tableId/derive/propose  { from, goal?, targets?, unmatched?, rows?, mode? }
 *        200 { rules, fields: [{ key, name, type, options? }], fill: { <target>: 0..1 },
 *              notFound: { <target>: { count, values } }, dropped: [{ target, kind, reason }], sampled }
 *        `rows` are sample rows for a table that is new or empty (the values of `from` in them).
 *        `mode`: ai (rules from the model, the default), static (fixed rules, no model) or formula (one
 *        split formula from the model, a `formula` rule).
 *   A try or a proposal WITH sample `rows` also works on a table the designer has not saved yet
 *   (the path's tableId is not in the saved model): it is taken as a table without fields, and
 *   nothing stored is read. Without rows, and for `run`, such a table is the 404 it always was.
 *
 * `run` runs the table's SAVED rules over the rows it already holds, as a job in the background
 * (appStudio/derive/deriveBackfill.mts); the GET reads its progress. `try` runs rules that are
 * not saved yet on a few rows and writes nothing (deriveTry.mts). `propose` asks the
 * organisation's fast-tier model for rules from a sample of one field's values and stores nothing
 * (usecases/studioDerivePropose.mts).
 *
 * Owner only, like the mailbox import routes: a run rewrites the table, a try-out and a proposal
 * read its rows, and a proposal spends the owner's AI budget. Anyone else gets the uniform 404, so
 * ownership cannot be probed; manage_apps is asked as for every authoring route. Each route has a
 * named limiter of its own.
 */

import { createRequire } from 'node:module';
import type { NextFunction, Request, Response } from 'express';
import type { DeriveTable } from '../appStudio/derive/deriveShape.mts';
import type { DryRun, Pending } from '../appStudio/derive/deriveBackfill.mts';
import type { Tried, TryInput } from '../appStudio/derive/deriveTry.mts';
import type { ProposeBody as ProposeInput, Proposed } from '../usecases/studioDerivePropose.mts';
import type { TableJob } from '../stores/studioAppData/tableJobs.mts';

const nodeRequire = createRequire(import.meta.url);

type Handler = (req: Request, res: Response, next: NextFunction) => unknown;
type App = { id: string; userId: string; organizationId?: string | null };
type Model = { tables?: DeriveTable[]; connectors?: unknown };
type Ctx = { app: App; model: Model; table: DeriveTable };
type Req = Request<{ id: string; tableId: string }>;
type DraftFieldInput = { key: string; type: string; name?: string };

export type DeriveRouteDeps = {
    getApp: (id: string) => Promise<App | null>;
    getModel: (app: App) => Promise<Model | null>;
    start: (ctx: Ctx) => Promise<{ jobId: string; status: 'running'; finished?: Promise<unknown> }>;
    status: (ctx: Ctx) => Promise<TableJob | null>;
    pending: (ctx: Ctx) => Promise<Pending>;
    dryRun: (ctx: Ctx, opts: { sample?: number; rules?: Array<Record<string, unknown>>; fields?: DraftFieldInput[] }) => Promise<DryRun>;
    tryRules: (ctx: Ctx, input: TryInput) => Promise<Tried>;
    propose: (ctx: Ctx, body: ProposeInput, who: { userId: string }) => Promise<Proposed>;
};

const express = nodeRequire('express') as typeof import('express');
const { HttpError } = nodeRequire('../core/http/errors') as { HttpError: new (status: number, code: string, message: string) => Error };
const { validate } = nodeRequire('../core/http/validate.js') as { validate: (schemas: Record<string, unknown>) => Handler };
const { z, bodyOf, closedObject, worded, flag } = nodeRequire('../core/http/schemaParts.js') as typeof import('../core/http/schemaParts.js');

const MAX_RULES = 40;
const MAX_TRY_ROWS = 200;
const MAX_SAMPLE_DIFFS = 100;
/** The fields a try may name: every field a table can hold (the split wizard sends the table it is designing). */
const MAX_DRAFT_FIELDS = (nodeRequire('../core/dataEngine/dataModel/vocabulary.js') as { DATA_LIMITS: { MAX_FIELDS_PER_TABLE: number } }).DATA_LIMITS.MAX_FIELDS_PER_TABLE;
const ID_TEXT = 'id is the app id.';
const TABLE_TEXT = 'tableId is the id of a table of the app.';
const TableParams = closedObject({
    id: worded(ID_TEXT).min(1, ID_TEXT).max(200, ID_TEXT),
    tableId: worded(TABLE_TEXT).min(1, TABLE_TEXT).max(200, TABLE_TEXT),
}, 'A table address');

const whole = (message: string, min: number, max: number) => z.number({ error: message }).int(message).min(min, message).max(max, message);
const text = (message: string, max: number) => worded(message).trim().min(1, message).max(max, message);
const SAMPLE_TEXT = `sample is a whole number from 0 to ${MAX_SAMPLE_DIFFS}: how many changed rows to show.`;

const RULES_TEXT = `rules is a list of at most ${MAX_RULES} rules.`;
const ROWS_TEXT = `rows is a list of at most ${MAX_TRY_ROWS} rows, each an object of field values.`;
const DRAFT_TEXT = `fields lists at most ${MAX_DRAFT_FIELDS} fields that are being designed and not saved yet.`;
const DRAFT_KEY_TEXT = 'A field being designed has a key.';
const DRAFT_TYPE_TEXT = 'A field being designed has a type.';
const DRAFT_NAME_TEXT = 'The name of a field being designed is at most 200 characters.';
const TRY_SAMPLE_TEXT = `sample is a whole number from 1 to ${MAX_TRY_ROWS}: how many stored rows to try the rules on.`;
const DESTINATION_TEXT = 'destination is { kind: "fields" } or { kind: "details", table: <table id>, link: <id of its relation field to this table> }.';
const destinationText = (max: number) => worded(DESTINATION_TEXT).min(1, DESTINATION_TEXT).max(max, DESTINATION_TEXT);
const Destination = z.discriminatedUnion('kind', [
    closedObject({ kind: z.literal('fields') }, 'A destination'),
    closedObject({ kind: z.literal('details'), table: destinationText(200), link: destinationText(200) }, 'A destination'),
], { error: DESTINATION_TEXT });
const Rules = z.array(z.record(z.string(), z.unknown(), { error: RULES_TEXT }), { error: RULES_TEXT }).max(MAX_RULES, RULES_TEXT);
const DraftFields = z.array(closedObject({
    key: text(DRAFT_KEY_TEXT, 63),
    type: text(DRAFT_TYPE_TEXT, 20),
    name: worded(DRAFT_NAME_TEXT).max(200, DRAFT_NAME_TEXT).optional(),
}, 'A field being designed'), { error: DRAFT_TEXT }).max(MAX_DRAFT_FIELDS, DRAFT_TEXT);
/** A rule is checked by the validator a save uses (appStudio/derive/deriveValidate.mts), which answers in sentences. */
const TryBody = bodyOf({
    rules: Rules,
    rows: z.array(z.record(z.string(), z.unknown(), { error: ROWS_TEXT }), { error: ROWS_TEXT }).max(MAX_TRY_ROWS, ROWS_TEXT).optional(),
    sample: whole(TRY_SAMPLE_TEXT, 1, MAX_TRY_ROWS).optional(),
    fields: DraftFields.optional(),
    destination: Destination.optional(),
}, 'Trying rules');
const RunBody = bodyOf({
    dryRun: flag('dryRun is true or false.').optional(),
    sample: whole(SAMPLE_TEXT, 0, MAX_SAMPLE_DIFFS).optional(),
    rules: Rules.min(1, RULES_TEXT).optional(),
    fields: DraftFields.optional(),
}, 'Running the rules');

const FROM_TEXT = 'from is the key of the field the rules read.';
const GOAL_TEXT = 'goal says in at most 1000 characters what to find.';
const TARGETS_TEXT = 'targets lists at most 12 field keys to fill.';
const UNMATCHED_TEXT = 'unmatched lists at most 50 values the rules gave nothing for.';
const MAX_PROPOSE_ROWS = 2000;
const PROPOSE_ROWS_TEXT = `rows is a list of at most ${MAX_PROPOSE_ROWS} sample rows, each an object of field values.`;
const ProposeBody = bodyOf({
    from: text(FROM_TEXT, 63),
    goal: text(GOAL_TEXT, 1000).optional(),
    targets: z.array(text(TARGETS_TEXT, 63), { error: TARGETS_TEXT }).max(12, TARGETS_TEXT).optional(),
    unmatched: z.array(worded(UNMATCHED_TEXT).max(1000, UNMATCHED_TEXT), { error: UNMATCHED_TEXT }).max(50, UNMATCHED_TEXT).optional(),
    rows: z.array(z.record(z.string(), z.unknown(), { error: PROPOSE_ROWS_TEXT }), { error: PROPOSE_ROWS_TEXT }).max(MAX_PROPOSE_ROWS, PROPOSE_ROWS_TEXT).optional(),
    mode: z.enum(['ai', 'static', 'formula'], { error: 'mode is ai (ask the model for rules), static (fixed rules, no model) or formula (ask the model for one split formula).' }).optional(),
}, 'Proposing rules');

function defaultDeps(): DeriveRouteDeps {
    const backfill = () => nodeRequire('../appStudio/derive/deriveBackfill.mts') as typeof import('../appStudio/derive/deriveBackfill.mts');
    return {
        getApp: (id) => nodeRequire('../stores/studioAppStore.js').getStudioApp(id),
        getModel: async (app) => (await nodeRequire('../stores/studioAppDataStore.js').getDataModel(app.id, app.userId))?.model || null,
        start: (ctx) => backfill().startBackfill(ctx),
        status: (ctx) => backfill().backfillStatus(ctx),
        pending: (ctx) => backfill().backfillPending(ctx),
        dryRun: (ctx, opts) => (opts.rules
            ? (nodeRequire('../appStudio/derive/deriveTry.mts') as typeof import('../appStudio/derive/deriveTry.mts')).dryRunRules(ctx, { rules: opts.rules, fields: opts.fields, sample: opts.sample })
            : backfill().dryRunBackfill(ctx, { sample: opts.sample })),
        tryRules: (ctx, input) => (nodeRequire('../appStudio/derive/deriveTry.mts') as typeof import('../appStudio/derive/deriveTry.mts')).tryRules(ctx, input),
        propose: (ctx, body, who) => (nodeRequire('../usecases/studioDerivePropose.mts') as typeof import('../usecases/studioDerivePropose.mts')).proposeRules(ctx, body, who),
    };
}

type LimiterName = 'deriveRunLimiter' | 'deriveTryLimiter' | 'deriveProposeLimiter' | 'jobStatusLimiter';

/** Sign-in, manage_apps, and the route's own limiter. */
function defaultGates(limiter: LimiterName): Handler[] {
    const { requireAuth } = nodeRequire('../auth/permissions.js') as { requireAuth: Handler };
    const { requireManageApps } = nodeRequire('./studioApps/access.js') as { requireManageApps: Handler };
    const limiters = nodeRequire('../appStudio/rateLimits.js') as Record<LimiterName, Handler>;
    return [requireAuth, requireManageApps, limiters[limiter]];
}

const userIdOf = (req: Request): string => String((req.session as unknown as { user?: { id?: string } })?.user?.id || '');

/**
 * A table the designer made and has not saved yet (an import into a new table): only a try or a
 * proposal that brings its own sample `rows` may work on it, as a table without fields (the draft
 * `fields` of a try, or a proposal's unsaved source, join it there). Nothing stored is read for it.
 */
function draftTableOf(req: Req): DeriveTable | null {
    const rows = (req.body as { rows?: unknown } | undefined)?.rows;
    return Array.isArray(rows) && rows.length > 0 ? { id: req.params.tableId, key: '', fields: [] } : null;
}

/** The owner's app, its model and the table the path names (or, with `draft`, an unsaved one); answers the 404 itself and returns null. */
async function loadOwnedTable(req: Req, res: Response, deps: DeriveRouteDeps, draft: boolean): Promise<Ctx | null> {
    const app = await deps.getApp(req.params.id);
    if (!app || !app.userId || app.userId !== userIdOf(req)) { res.status(404).json({ error: 'App not found' }); return null; }
    const model = await deps.getModel(app);
    const table = (model?.tables || []).find((t) => t && t.id === req.params.tableId) || (model && draft ? draftTableOf(req) : null);
    if (!model || !table) { res.status(404).json({ error: 'Table not found' }); return null; }
    return { app: { id: app.id, userId: app.userId, organizationId: app.organizationId || null }, model, table };
}

/** A route on the owner's table: the loader, then the work. A thrown HttpError is answered by the terminal handler. */
function owned(deps: DeriveRouteDeps, work: (ctx: Ctx, req: Req, res: Response) => Promise<void>, opts: { draft?: boolean } = {}) {
    return async (req: Req, res: Response): Promise<void> => {
        const ctx = await loadOwnedTable(req, res, deps, opts.draft === true);
        if (ctx) await work(ctx, req, res);
    };
}

/** What a dry run gets from its body: the sample size, and unsaved rules with their draft fields when there are any. */
function dryRunOpts(body: { sample?: number; rules?: Array<Record<string, unknown>>; fields?: DraftFieldInput[] }): Parameters<DeriveRouteDeps['dryRun']>[1] {
    const opts: Parameters<DeriveRouteDeps['dryRun']>[1] = {};
    if (body.sample !== undefined) opts.sample = body.sample;
    if (body.rules) opts.rules = body.rules;
    if (body.fields) opts.fields = body.fields;
    return opts;
}

/** Unsaved rules are tried, never run over the table: a real run with `rules` is refused before anything is read. */
function refuseRulesOutsideDryRun(req: Request, _res: Response, next: NextFunction): void {
    const body = (req.body || {}) as { dryRun?: boolean; rules?: unknown };
    if (body.rules !== undefined && body.dryRun !== true) {
        next(new HttpError(400, 'rules_need_dry_run', 'rules are only tried in a dry run (dryRun: true); a run uses the saved rules.'));
        return;
    }
    next();
}

/** The router, with its gates and its work injectable for a test (`gates` stands for every route's). */
export function deriveRouter({ deps = defaultDeps(), gates }: { deps?: DeriveRouteDeps; gates?: Handler[] } = {}) {
    const router = express.Router();
    const gated = (limiter: LimiterName): Handler[] => gates ?? defaultGates(limiter);
    const path = (tail: string) => `/:id/data/tables/:tableId/derive/${tail}`;
    router.post(path('run'), ...gated('deriveRunLimiter'), express.json({ limit: '256kb' }), validate({ params: TableParams, body: RunBody }),
        refuseRulesOutsideDryRun,
        owned(deps, async (ctx, req, res) => {
            const body = (req.body || {}) as { dryRun?: boolean; sample?: number; rules?: Array<Record<string, unknown>>; fields?: DraftFieldInput[] };
            if (body.dryRun) { res.json(await deps.dryRun(ctx, dryRunOpts(body))); return; }
            const started = await deps.start(ctx);
            res.status(202).json({ jobId: started.jobId, status: started.status });
        }));
    router.get(path('run'), ...gated('jobStatusLimiter'), validate({ params: TableParams }),
        owned(deps, async (ctx, _req, res) => {
            const [job, pending] = await Promise.all([deps.status(ctx), deps.pending(ctx)]);
            res.json({ job, pending });
        }));
    router.post(path('try'), ...gated('deriveTryLimiter'), express.json({ limit: '1mb' }), validate({ params: TableParams, body: TryBody }),
        owned(deps, async (ctx, req, res) => {
            res.json(await deps.tryRules(ctx, req.body as TryInput));
        }, { draft: true }));
    router.post(path('propose'), ...gated('deriveProposeLimiter'), express.json({ limit: '128kb' }), validate({ params: TableParams, body: ProposeBody }),
        owned(deps, async (ctx, req, res) => {
            res.json(await deps.propose(ctx, req.body as ProposeInput, { userId: userIdOf(req) }));
        }, { draft: true }));
    return router;
}

export const studioAppDeriveRouter = deriveRouter();
