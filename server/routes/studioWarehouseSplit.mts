/**
 * App Studio: what one row of a model table is, and a group of its columns split into a table of
 * their own (appStudio/warehouse/modelSplit.mts), mounted at /api/studio-apps beside the warehouse
 * routes (index.js). The owner's alone, like every model table route: anyone else gets the uniform
 * 404 of an unknown app; manage_apps is asked and each route has its named limiter, as there.
 *
 *   POST /:id/warehouse/models/:tableId/grain          { fields, label? }  200 { tableId, grain, repeats }: what one row is
 *        (the grain check every refresh runs; no fields takes it away) and how many rows of the live table repeat it now
 *   POST /:id/warehouse/models/:tableId/split/preview  { key, columns, rule, order?, unknown? }  200 { errors, rows, capped, cap,
 *        newRows, collapsed, unknownRows, disagree, columns, examples, examplesHidden, rule }: a split counted before it is
 *        made, read as the owner; examples are keys whose rows disagree, none when a key column is personal (examplesHidden)
 *   POST /:id/warehouse/models/:tableId/split          { name, key, columns, rule, order?, unknown?, dropColumns?, confirm? }
 *        201 { tableId, jobId, originalJobId }: the new table of things (and, with dropColumns, the original without the moved
 *        columns) in one save of the data model; 409 model_fields_in_use with `details.impact` until confirm; 422 invalid_split
 *
 *   POST /:id/warehouse/models/:tableId/shape          {}  200 { errors, rows, capped, cap, grain, things, notThings, facts, date }:
 *        "Make this a model", the plan found from the rows (appStudio/warehouse/modelPlan.mts): the things in the table
 *        with their keys, columns and counts, read as the owner; counts and column names, never a value
 *   POST /:id/warehouse/models/:tableId/make-model     { things: [{ key, name, columns, rule, order?, unknown? }], grain?,
 *        grainLabel?, confirm? }  201 { tableId, things, originalJobId }: every thing split off and linked from the
 *        original, and what one row is, in one save; 409 model_fields_in_use with `details.impact` until confirm
 *   POST /:id/warehouse/key-map/preview                { sources, columns, match, unknown?, name? }  200 { errors, rows, capped,
 *        cap, things, inSeveral, unknownRows, sources }: one thing from several sources counted before it is made
 *   POST /:id/warehouse/key-map                        { name, sources, columns, match, unknown? }  201 { tableId, jobId }:
 *        the table of things from several sources (appStudio/warehouse/modelKeyMap.mts); 422 invalid_key_map
 *
 * All of them answer 409 with the warehouse gate's code when the warehouse is not available, and 404
 * table_not_found for a table that is not a model table of the app.
 */

import { createRequire } from 'node:module';
import type { Request } from 'express';
import type { SplitInput, SplitShape } from '../appStudio/warehouse/modelSplit.mts';
import { AppParams, ModelParams, NoBody, defaultDeps, defaultGates, idOf, owned, userIdOf, type Handler, type LimiterName, type WarehouseRouteDeps } from './studioWarehouse.mts';

const nodeRequire = createRequire(import.meta.url);
const express = nodeRequire('express') as typeof import('express');
const { validate } = nodeRequire('../core/http/validate.js') as { validate: (schemas: Record<string, unknown>) => Handler };
const { bodyOf, flag, idList, worded, z } = nodeRequire('../core/http/schemaParts.js') as typeof import('../core/http/schemaParts.js');

type Split = typeof import('../appStudio/warehouse/modelSplit.mts');
type Plan = typeof import('../appStudio/warehouse/modelPlan.mts');
type KeyMap = typeof import('../appStudio/warehouse/modelKeyMap.mts');
type ApplyInput = import('../appStudio/warehouse/modelPlan.mts').ApplyPlanInput;
type KeyMapInput = import('../appStudio/warehouse/modelKeyMap.mts').KeyMapInput;

const GRAIN_FIELDS_TEXT = 'fields lists the fields that say what one row is, at most 8; none takes it away.';
const GRAIN_LABEL_TEXT = 'label is the words for one row ("an order line"), at most 120 characters, or null.';
const GrainBody = bodyOf({
    fields: idList(GRAIN_FIELDS_TEXT, 8),
    label: worded(GRAIN_LABEL_TEXT).trim().max(120, GRAIN_LABEL_TEXT).nullable().optional(),
}, 'What one row of a model table is');
const KEY_TEXT = 'key lists the 1 to 4 columns that identify one thing (a customer number).';
const COLUMNS_TEXT = 'columns lists the columns that go with the thing, at most 50.';
const RULE_TEXT = 'rule says which value counts when rows of one key disagree: "newest" (by order), "first" (by order, else the first loaded) or "common" (the most frequent).';
const ORDER_TEXT = 'order is the column (a date or a number) that says which row is the newest or the first.';
const UNKNOWN_TEXT = 'unknown is the text of the Unknown row (rows without a key), 1 to 120 characters.';
const NAME_TEXT = 'name is the name of the new table, 1 to 120 characters.';
const DROP_TEXT = 'dropColumns is true when the original table no longer keeps the moved columns.';
const CONFIRM_TEXT = 'confirm is true when the owner saw what dropping the moved columns breaks and splits anyway.';
const SHAPE = {
    key: idList(KEY_TEXT, 4).min(1, KEY_TEXT),
    columns: idList(COLUMNS_TEXT, 50),
    rule: z.enum(['newest', 'first', 'common'], { error: RULE_TEXT }),
    order: idOf(ORDER_TEXT).optional(),
    unknown: worded(UNKNOWN_TEXT).trim().min(1, UNKNOWN_TEXT).max(120, UNKNOWN_TEXT).optional(),
};
const PreviewBody = bodyOf(SHAPE, 'A split to count');
const SPLIT_NAME = worded(NAME_TEXT).trim().min(1, NAME_TEXT).max(120, NAME_TEXT);
const SplitBody = bodyOf({
    ...SHAPE,
    name: SPLIT_NAME,
    dropColumns: flag(DROP_TEXT).optional(),
    confirm: flag(CONFIRM_TEXT).optional(),
}, 'A split into a table of its own');

const THINGS_TEXT = 'things lists 1 to 8 tables of things, each { key, name, columns, rule, order?, unknown? }.';
const THING_KEY_TEXT = 'key is the column that identifies one thing.';
const GRAIN_TEXT = 'grain lists the fields that say what one row of the original is, at most 8.';
const Thing = z.object({
    key: idOf(THING_KEY_TEXT),
    name: SPLIT_NAME,
    columns: SHAPE.columns,
    rule: SHAPE.rule,
    order: SHAPE.order,
    unknown: SHAPE.unknown,
}, { error: THINGS_TEXT }).strict();
const MakeModelBody = bodyOf({
    things: z.array(Thing, { error: THINGS_TEXT }).min(1, THINGS_TEXT).max(8, THINGS_TEXT),
    grain: idList(GRAIN_TEXT, 8).optional(),
    grainLabel: worded(GRAIN_LABEL_TEXT).trim().max(120, GRAIN_LABEL_TEXT).nullable().optional(),
    confirm: flag(CONFIRM_TEXT).optional(),
}, 'A model made from a flat table');

const SOURCES_TEXT = 'sources lists 2 to 4 sources, each { table, key, label, columns?, map? }.';
const LABEL_TEXT = 'label names the source ("CRM"), 1 to 60 characters.';
const MAP_TEXT = 'map is the mapping table of a source: { table, from: the column with the source\'s key, to: the column with the key of the thing }.';
const MAP_COLUMNS_TEXT = 'columns maps a column of the thing to the column of this source that fills it, at most 50.';
const THING_COLUMNS_TEXT = 'columns lists the columns of the thing, at most 50.';
const MATCH_TEXT = 'match says how keys match: "same" (the same value) or "clean" (the same after trimming spaces and folding case).';
const Source = z.object({
    table: idOf(SOURCES_TEXT),
    key: idOf(KEY_TEXT),
    label: worded(LABEL_TEXT).trim().min(1, LABEL_TEXT).max(60, LABEL_TEXT),
    columns: z.record(z.string().max(200), idOf(MAP_COLUMNS_TEXT), { error: MAP_COLUMNS_TEXT }).refine((m) => Object.keys(m).length <= 50, MAP_COLUMNS_TEXT).optional(),
    map: z.object({ table: idOf(MAP_TEXT), from: idOf(MAP_TEXT), to: idOf(MAP_TEXT) }, { error: MAP_TEXT }).strict().optional(),
}, { error: SOURCES_TEXT }).strict();
const KEY_MAP = {
    sources: z.array(Source, { error: SOURCES_TEXT }).min(2, SOURCES_TEXT).max(4, SOURCES_TEXT),
    columns: idList(THING_COLUMNS_TEXT, 50),
    match: z.enum(['same', 'clean'], { error: MATCH_TEXT }),
    unknown: SHAPE.unknown,
};
const KeyMapPreviewBody = bodyOf({ ...KEY_MAP, name: SPLIT_NAME.optional() }, 'A key map to count');
const KeyMapBody = bodyOf({ ...KEY_MAP, name: SPLIT_NAME }, 'One table of things from several sources');

export type SplitRouteDeps = WarehouseRouteDeps & { split?: Split; plan?: Plan; keyMap?: KeyMap };

/** The router, with its gates and work injectable for a test (`gates` stands for every route's). */
export function warehouseSplitRouter({ deps = defaultDeps(), gates }: { deps?: SplitRouteDeps; gates?: Handler[] } = {}) {
    const app = express.Router();
    const gated = (limiter: LimiterName): Handler[] => gates ?? defaultGates(limiter);
    const json = express.json({ limit: '1mb' });
    const sp = (): Split => deps.split ?? (nodeRequire('../appStudio/warehouse/modelSplit.mts') as Split);
    const md = deps.modelDeps;
    const tableOf = (req: Request): string => String(req.params.tableId);
    app.post('/:id/warehouse/models/:tableId/grain', ...gated('change'), json, validate({ params: ModelParams, body: GrainBody }),
        owned(deps, async (a, req, res) => { res.json(await sp().setModelGrain(a, tableOf(req), req.body as { fields: string[]; label?: string | null }, md)); }));
    // The counts read the table's rows like a preview does, so they have the read limiter.
    app.post('/:id/warehouse/models/:tableId/split/preview', ...gated('read'), json, validate({ params: ModelParams, body: PreviewBody }),
        owned(deps, async (a, req, res) => { res.json(await sp().splitPreview(a, userIdOf(req), tableOf(req), req.body as SplitShape, md)); }));
    app.post('/:id/warehouse/models/:tableId/split', ...gated('change'), json, validate({ params: ModelParams, body: SplitBody }),
        owned(deps, async (a, req, res) => { res.status(201).json(await sp().splitModelTable(a, tableOf(req), req.body as SplitInput, userIdOf(req), md)); }));
    const pl = (): Plan => deps.plan ?? (nodeRequire('../appStudio/warehouse/modelPlan.mts') as Plan);
    const km = (): KeyMap => deps.keyMap ?? (nodeRequire('../appStudio/warehouse/modelKeyMap.mts') as KeyMap);
    // The plan counts the table's rows like a preview does, so it has the read limiter.
    app.post('/:id/warehouse/models/:tableId/shape', ...gated('read'), json, validate({ params: ModelParams, body: NoBody }),
        owned(deps, async (a, req, res) => { res.json(await pl().modelPlan(a, userIdOf(req), tableOf(req), md)); }));
    app.post('/:id/warehouse/models/:tableId/make-model', ...gated('change'), json, validate({ params: ModelParams, body: MakeModelBody }),
        owned(deps, async (a, req, res) => { res.status(201).json(await pl().applyModelPlan(a, tableOf(req), req.body as ApplyInput, userIdOf(req), md)); }));
    app.post('/:id/warehouse/key-map/preview', ...gated('read'), json, validate({ params: AppParams, body: KeyMapPreviewBody }),
        owned(deps, async (a, req, res) => { res.json(await km().keyMapPreview(a, userIdOf(req), { ...(req.body as KeyMapInput), name: (req.body as Partial<KeyMapInput>).name ?? '' }, md)); }));
    app.post('/:id/warehouse/key-map', ...gated('change'), json, validate({ params: AppParams, body: KeyMapBody }),
        owned(deps, async (a, req, res) => { res.status(201).json(await km().createKeyMap(a, req.body as KeyMapInput, userIdOf(req), md)); }));
    return app;
}

export const studioWarehouseSplitRouter = warehouseSplitRouter();
