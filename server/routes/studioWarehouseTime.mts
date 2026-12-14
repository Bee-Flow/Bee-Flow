/**
 * App Studio: history, pictures in time and tables in between of model tables
 * (appStudio/warehouse/modelTime.mts), mounted at /api/studio-apps beside the warehouse routes
 * (index.js). The owner's alone, as every warehouse route: a builder of the app hears `owner_only`,
 * anyone else the uniform 404 of an unknown app.
 *
 *   POST /:id/warehouse/models/:tableId/history   { columns, changedOn? }  200 { tableId, jobId }: keep history of
 *        these columns of a table of things (none: stop; the rows kept stay); a refresh is queued when it is on
 *   POST /:id/warehouse/models/:tableId/picture   { every, name? }  201 { tableId, jobId }: a new model table that
 *        keeps a picture of this table every day, week or month; its first picture is queued
 *   POST /:id/warehouse/models/:tableId/bridge    { bridge }  200 { tableId }: this table is a table in between
 *        (one row per pair, two links), which a measure may cross
 *
 * All: 404 table_not_found, 422 invalid_recipe with the validator's sentence, 409 with the warehouse
 * gate's code when the warehouse is not available.
 */

import { createRequire } from 'node:module';
import type { Request } from 'express';
import { ModelParams, defaultDeps, defaultGates, idOf, owned, userIdOf, type Handler, type LimiterName, type WarehouseRouteDeps } from './studioWarehouse.mts';

const nodeRequire = createRequire(import.meta.url);
const express = nodeRequire('express') as typeof import('express');
const { validate } = nodeRequire('../core/http/validate.js') as { validate: (schemas: Record<string, unknown>) => Handler };
const { bodyOf, choice, flag, idList, worded } = nodeRequire('../core/http/schemaParts.js') as typeof import('../core/http/schemaParts.js');

const COLUMNS_TEXT = 'columns lists the fields whose history is kept, at most 20; none stops keeping it.';
const CHANGED_ON_TEXT = 'changedOn is the date column that says when a row\'s values began, or null.';
const HistoryBody = bodyOf({
    columns: idList(COLUMNS_TEXT, 20),
    changedOn: idOf(CHANGED_ON_TEXT).nullable().optional(),
}, 'History of columns of a model table');
const EVERY_TEXT = 'every is "day", "week" or "month".';
const NAME_TEXT = 'name is the name of the new table, 1 to 120 characters.';
const PictureBody = bodyOf({
    every: choice(['day', 'week', 'month'], EVERY_TEXT),
    name: worded(NAME_TEXT).trim().min(1, NAME_TEXT).max(120, NAME_TEXT).optional(),
}, 'A picture in time of a model table');
const BRIDGE_TEXT = 'bridge is true when one row of the table is one pair (a customer in a segment).';
const BridgeBody = bodyOf({ bridge: flag(BRIDGE_TEXT) }, 'A table in between');

type Time = typeof import('../appStudio/warehouse/modelTime.mts');
type Every = import('../appStudio/warehouse/modelTime.mts').Every;

export type TimeRouteDeps = WarehouseRouteDeps & { time?: Time };

/** The router, with its gates and work injectable for a test (`gates` stands for every route's). */
export function warehouseTimeRouter({ deps = defaultDeps(), gates }: { deps?: TimeRouteDeps; gates?: Handler[] } = {}) {
    const app = express.Router();
    const gated = (limiter: LimiterName): Handler[] => gates ?? defaultGates(limiter);
    const json = express.json({ limit: '16kb' });
    const md = deps.modelDeps;
    const tm = (): Time => deps.time ?? (nodeRequire('../appStudio/warehouse/modelTime.mts') as Time);
    const tableOf = (req: Request): string => String(req.params.tableId);
    app.post('/:id/warehouse/models/:tableId/history', ...gated('change'), json, validate({ params: ModelParams, body: HistoryBody }),
        owned(deps, async (a, req, res) => { res.json(await tm().setHistory(a, tableOf(req), req.body as { columns: string[]; changedOn?: string | null }, userIdOf(req), md)); }));
    app.post('/:id/warehouse/models/:tableId/picture', ...gated('change'), json, validate({ params: ModelParams, body: PictureBody }),
        owned(deps, async (a, req, res) => {
            const body = req.body as { every: Every; name?: string };
            res.status(201).json(await tm().makePicture(a, { from: tableOf(req), every: body.every, ...(body.name ? { name: body.name } : {}) }, userIdOf(req), md));
        }));
    app.post('/:id/warehouse/models/:tableId/bridge', ...gated('change'), json, validate({ params: ModelParams, body: BridgeBody }),
        owned(deps, async (a, req, res) => { res.json(await tm().setBridge(a, tableOf(req), req.body as { bridge: boolean }, userIdOf(req), md)); }));
    return app;
}

export const studioWarehouseTimeRouter = warehouseTimeRouter();
