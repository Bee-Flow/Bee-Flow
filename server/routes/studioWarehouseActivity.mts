/**
 * App Studio: the Activity list of an app's Data area (appStudio/warehouse/activity.mts), mounted at
 * /api/studio-apps beside the warehouse routes (index.js). The owner's alone, like every warehouse read:
 * anyone else gets the uniform 404 of an unknown app; manage_apps is asked and the route has the read
 * limiter of the warehouse routes.
 *
 *   GET /:id/warehouse/activity?tableId&kind&problems&before&limit  200 { waiting, items, next, lastRunAt }:
 *       the loads and refreshes newest first, a page at a time (`before` = the `next` of the page before,
 *       `limit` 1 to 100, default 25), and on the first page what waits for the owner: rows a check held
 *       back (with rows changed, new and gone, what the new rows have in common, up to three example rows of
 *       a table without personal columns, what reads the table), values in quarantine, failed runs.
 *       `tableId` keeps one table or source, `kind` loads, refreshes or held refreshes, `problems` only runs
 *       that failed, were held or warned. 409 with the warehouse gate's code when the warehouse is not available.
 */

import { createRequire } from 'node:module';
import type { ActivityDeps, ActivityQuery as Query } from '../appStudio/warehouse/activity.mts';
import { AppParams, defaultDeps, defaultGates, idOf, owned, type Handler, type LimiterName, type WarehouseRouteDeps } from './studioWarehouse.mts';

const nodeRequire = createRequire(import.meta.url);
const express = nodeRequire('express') as typeof import('express');
const { validate } = nodeRequire('../core/http/validate.js') as { validate: (schemas: Record<string, unknown>) => Handler };
const { queryOf, worded, flag, wholeNumber, choice } = nodeRequire('../core/http/schemaParts.js') as typeof import('../core/http/schemaParts.js');

const TABLE_TEXT = 'tableId is the id of a table or a source of the app: only its runs and what waits for it.';
const BEFORE_TEXT = 'before is the id of the last run of the page before (the answer\'s next).';
const ActivityQuery = queryOf({
    tableId: idOf(TABLE_TEXT).optional(),
    kind: choice(['load', 'refresh', 'held'], 'kind is load, refresh or held.').optional(),
    problems: flag('problems is true (only runs that failed, were held or warned) or false.').optional(),
    before: worded(BEFORE_TEXT).min(1, BEFORE_TEXT).max(18, BEFORE_TEXT).optional(),
    limit: wholeNumber('limit is a whole number from 1 to 100.', { min: 1, max: 100 }).optional(),
}, 'The activity list');

export type ActivityRouteDeps = WarehouseRouteDeps & { activityDeps?: ActivityDeps };

/** The router, with its gates and work injectable for a test (`gates` stands for every route's). */
export function warehouseActivityRouter({ deps = defaultDeps(), gates }: { deps?: ActivityRouteDeps; gates?: Handler[] } = {}) {
    const app = express.Router();
    const gated = (limiter: LimiterName): Handler[] => gates ?? defaultGates(limiter);
    app.get('/:id/warehouse/activity', ...gated('read'), validate({ params: AppParams, query: ActivityQuery }),
        owned(deps, async (a, req, res) => {
            const act = nodeRequire('../appStudio/warehouse/activity.mts') as typeof import('../appStudio/warehouse/activity.mts');
            res.json(await act.activityView(a, req.query as Query, deps.activityDeps));
        }));
    return app;
}

export const studioWarehouseActivityRouter = warehouseActivityRouter();
