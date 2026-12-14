/**
 * App Studio: what the query editor reads next to the rows of a step, mounted at /api/studio-apps
 * beside the warehouse routes (index.js). Every one is a READ of the app's raw data, so every one
 * is the owner's alone: a builder of the app hears `owner_only`, anyone else the uniform 404 of an
 * unknown app, and each counts against the read limiter (STUDIO_WH_READ_RPM) like the preview of
 * the rows does. Nothing here is saved, and nothing goes to the AI model.
 *
 *   POST /:id/warehouse/query/measure           { tableId?, steps }  200 { steps: [{ index, rows, capped, problem, effect? }], cap }
 *        how many rows each step leaves, counted up to STUDIO_QUERY_COUNT_ROWS (queryPreview.mts)
 *   POST /:id/warehouse/query/profile           { tableId?, steps, upTo? }  200 { index, errors, columns, rows, truncated, cap, leftOut }
 *        the profile of the columns after a step: filled, empty, different, smallest, largest and most
 *        frequent values; a profile of the first rows only says `truncated` (columnProfile.mts)
 *   POST /:id/warehouse/models/:tableId/quarantine { steps? }  200 { rows, groups, total, truncated, keptDays }
 *        the values the load of the raw tables of a model table could not store, set aside (quarantine.mts)
 *   POST /:id/warehouse/query/column-check      { tableId?, steps, upTo?, name, expr, examples? }  200 { ok, errors, name, expr, step,
 *        type, personal, reads, rows, filled, empty, capped, cap, examples }: one more column after a step, as a person typed it
 *        or as it was found: the step's own check, then one SQL count over the whole step (recipeExprPropose.mts)
 *   POST /:id/warehouse/query/column-suggest    { tableId?, steps, upTo?, name?, examples }  200 { suggestions, searched, cut, columns }:
 *        a formula found from a few rows with the result wanted for each. It is searched by code in the dialect's fixed set of
 *        functions, never by a model; every candidate is checked as above. The values a person typed stay on this server.
 *
 * A step a person typed is validated and compiled by its own kind (core/dataEngine/recipeSteps) and
 * the statements are bound: a route here never builds SQL from text. All of them answer 409 with the
 * warehouse gate's code when the warehouse is not available.
 */

import { createRequire } from 'node:module';
import type { Request } from 'express';
import type { QueryInput } from '../appStudio/warehouse/queryPreview.mts';
import { AppParams, ModelParams, defaultDeps, defaultGates, idOf, owned, steps, userIdOf, type Handler, type LimiterName, type WarehouseRouteDeps } from './studioWarehouse.mts';

const nodeRequire = createRequire(import.meta.url);
const express = nodeRequire('express') as typeof import('express');
const { validate } = nodeRequire('../core/http/validate.js') as { validate: (schemas: Record<string, unknown>) => Handler };
const { bodyOf, closedObject, wholeNumber, worded, z } = nodeRequire('../core/http/schemaParts.js') as typeof import('../core/http/schemaParts.js');

type Preview = typeof import('../appStudio/warehouse/queryPreview.mts');
type Quarantine = typeof import('../appStudio/warehouse/quarantine.mts');
type Propose = typeof import('../appStudio/warehouse/recipeExprPropose.mts');

const MODEL_TEXT = 'tableId is the id of a model table of the app.';
const UPTO_TEXT = 'upTo is the number of the step (from 0) the profile is of.';
const MeasureBody = bodyOf({ tableId: idOf(MODEL_TEXT).optional(), steps }, 'The steps to count');
const ProfileBody = bodyOf({ tableId: idOf(MODEL_TEXT).optional(), steps, upTo: wholeNumber(UPTO_TEXT, { min: 0, max: 99 }).optional() }, 'The steps to profile');
const QuarantineBody = bodyOf({ steps: steps.optional() }, 'The quarantine of a model table');
const NAME_TEXT = 'name is the name of the new column, 1 to 60 characters.';
const EXPR_TEXT = 'expr is the formula of the new column, 1 to 2000 characters.';
const EXAMPLES_TEXT = 'examples lists rows with the result wanted for each: { values: { <column>: value }, output }, at most 100.';
const EXAMPLE_VALUE = z.union([z.string().max(1000), z.number(), z.boolean(), z.null()], { error: EXAMPLES_TEXT });
const Example = closedObject({
    values: z.record(z.string().max(100), EXAMPLE_VALUE, { error: EXAMPLES_TEXT }),
    output: worded(EXAMPLES_TEXT).max(400, EXAMPLES_TEXT),
}, 'An example row');
const examples = z.array(Example, { error: EXAMPLES_TEXT }).max(100, EXAMPLES_TEXT);
const AFTER = { tableId: idOf(MODEL_TEXT).optional(), steps, upTo: wholeNumber(UPTO_TEXT, { min: 0, max: 99 }).optional() };
const CheckBody = bodyOf({
    ...AFTER, name: worded(NAME_TEXT).trim().min(1, NAME_TEXT).max(60, NAME_TEXT),
    expr: worded(EXPR_TEXT).trim().min(1, EXPR_TEXT).max(2000, EXPR_TEXT), examples: examples.optional(),
}, 'A new column to check');
const SuggestBody = bodyOf({ ...AFTER, name: worded(NAME_TEXT).trim().min(1, NAME_TEXT).max(60, NAME_TEXT).optional(), examples: examples.min(1, EXAMPLES_TEXT) }, 'A column to find from examples');

export type QueryRouteDeps = WarehouseRouteDeps & {
    preview?: Preview;
    quarantine?: Quarantine;
    propose?: Propose;
    modelDeps?: import('../appStudio/warehouse/modelTables.mts').ModelDeps;
};

/** The router, with its gates and work injectable for a test (`gates` stands for every route's). */
export function warehouseQueryRouter({ deps = defaultDeps(), gates }: { deps?: QueryRouteDeps; gates?: Handler[] } = {}) {
    const app = express.Router();
    const gated = (limiter: LimiterName): Handler[] => gates ?? defaultGates(limiter);
    const json = express.json({ limit: '1mb' });
    const preview = (): Preview => deps.preview ?? (nodeRequire('../appStudio/warehouse/queryPreview.mts') as Preview);
    const quarantine = (): Quarantine => deps.quarantine ?? (nodeRequire('../appStudio/warehouse/quarantine.mts') as Quarantine);
    const propose = (): Propose => deps.propose ?? (nodeRequire('../appStudio/warehouse/recipeExprPropose.mts') as Propose);
    const md = deps.modelDeps;
    // A preview, a count and a profile follow every step the owner clicks: they have the read limiter.
    app.post('/:id/warehouse/query/measure', ...gated('read'), json, validate({ params: AppParams, body: MeasureBody }),
        owned(deps, async (a, req: Request, res) => { res.json(await preview().measureSteps(a, userIdOf(req), req.body as QueryInput, md)); }));
    app.post('/:id/warehouse/query/profile', ...gated('read'), json, validate({ params: AppParams, body: ProfileBody }),
        owned(deps, async (a, req: Request, res) => { res.json(await preview().profileStep(a, userIdOf(req), req.body as QueryInput, md)); }));
    app.post('/:id/warehouse/models/:tableId/quarantine', ...gated('read'), json, validate({ params: ModelParams, body: QuarantineBody }),
        owned(deps, async (a, req: Request, res) => { res.json(await quarantine().listQuarantine(a, userIdOf(req), { tableId: String(req.params.tableId), steps: (req.body as { steps?: unknown[] }).steps }, md)); }));
    app.post('/:id/warehouse/query/column-check', ...gated('read'), json, validate({ params: AppParams, body: CheckBody }),
        owned(deps, async (a, req: Request, res) => { res.json(await propose().checkColumn(a, userIdOf(req), req.body as import('../appStudio/warehouse/recipeExprPropose.mts').ColumnInput, md)); }));
    app.post('/:id/warehouse/query/column-suggest', ...gated('read'), json, validate({ params: AppParams, body: SuggestBody }),
        owned(deps, async (a, req: Request, res) => { res.json(await propose().suggestColumn(a, userIdOf(req), req.body as Parameters<Propose['suggestColumn']>[2], md)); }));
    return app;
}

export const studioWarehouseQueryRouter = warehouseQueryRouter();
