/**
 * App Studio: "rebuild from … to …" of a model table, mounted at /api/studio-apps beside the warehouse
 * routes (index.js). The owner's alone, as every warehouse route: a builder of the app hears
 * `owner_only`, anyone else the uniform 404 of an unknown app.
 *
 *   POST /:id/warehouse/models/:tableId/rebuild-preview   { field, from, to }  200 { field, from, to, rowsNow, rowsAfter }:
 *        how many rows the period holds now and would hold after a rebuild; rowsAfter is null when making the
 *        recipe again takes longer than a preview may (appStudio/warehouse/periodRebuildView.mts)
 *   POST /:id/warehouse/models/:tableId/rebuild           { field, from, to }  202 { jobId }:
 *        queue the rebuild: the period's rows go and the recipe makes them again from the raw rows, in one
 *        transaction, other periods untouched (appStudio/warehouse/periodRebuild.mts); audited
 *
 * Both: 404 table_not_found, 422 period_field (not a date field of the table) | period_range (from after to, not a
 * day); the preview 409 table_not_filled, the rebuild 409 refresh_busy | held_waiting. Both answer 409 with the
 * warehouse gate's code when the warehouse is not available. Days are written yyyy-mm-dd and both ends count.
 */

import { createRequire } from 'node:module';
import type { Period } from '../appStudio/warehouse/periodRebuild.mts';
import { ModelParams, defaultDeps, defaultGates, owned, userIdOf, type Handler, type LimiterName, type WarehouseRouteDeps } from './studioWarehouse.mts';

const nodeRequire = createRequire(import.meta.url);
const express = nodeRequire('express') as typeof import('express');
const { validate } = nodeRequire('../core/http/validate.js') as { validate: (schemas: Record<string, unknown>) => Handler };
const { bodyOf, worded } = nodeRequire('../core/http/schemaParts.js') as typeof import('../core/http/schemaParts.js');

const FIELD_TEXT = 'field is the key of a date field of the table.';
const DAY_TEXT = 'from and to are days, written yyyy-mm-dd.';
const PeriodBody = bodyOf({
    field: worded(FIELD_TEXT).trim().min(1, FIELD_TEXT).max(200, FIELD_TEXT),
    from: worded(DAY_TEXT).trim().length(10, DAY_TEXT),
    to: worded(DAY_TEXT).trim().length(10, DAY_TEXT),
}, 'A period of a model table');

type View = typeof import('../appStudio/warehouse/periodRebuildView.mts');

/** The router, with its gates and work injectable for a test (`gates` stands for every route's). */
export function warehouseRebuildRouter({ deps = defaultDeps(), gates }: { deps?: WarehouseRouteDeps; gates?: Handler[] } = {}) {
    const app = express.Router();
    const gated = (limiter: LimiterName): Handler[] => gates ?? defaultGates(limiter);
    const json = express.json({ limit: '16kb' });
    const md = deps.modelDeps;
    const view = () => nodeRequire('../appStudio/warehouse/periodRebuildView.mts') as View;
    app.post('/:id/warehouse/models/:tableId/rebuild-preview', ...gated('read'), json, validate({ params: ModelParams, body: PeriodBody }),
        owned(deps, async (a, req, res) => {
            res.json(await view().previewPeriod(a, String(req.params.tableId), req.body as Period, md));
        }));
    app.post('/:id/warehouse/models/:tableId/rebuild', ...gated('change'), json, validate({ params: ModelParams, body: PeriodBody }),
        owned(deps, async (a, req, res) => {
            res.status(202).json(await view().queuePeriodRebuild(a, String(req.params.tableId), req.body as Period, userIdOf(req), md));
        }));
    return app;
}

export const studioWarehouseRebuildRouter = warehouseRebuildRouter();
