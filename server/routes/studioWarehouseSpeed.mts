/**
 * App Studio: the Speed panel of a model table, mounted at /api/studio-apps beside the warehouse
 * routes (index.js). The owner's alone, as every warehouse route: a builder of the app hears
 * `owner_only`, anyone else the uniform 404 of an unknown app.
 *
 *   GET  /:id/warehouse/models/:tableId/speed   200 { tableId, name, rows, indexes, budget, questions, slow, proposals, leftAlone }:
 *        every index the refresh builds with its columns and reason, the learned ones too, and what the question
 *        log knows of the table: its slow questions, what was done about them, what was left alone and why
 *        (appStudio/warehouse/modelSpeed.mts); 404 table_not_found
 *   POST /:id/warehouse/models/:tableId/speed   { action: "pin" | "remove" | "dismiss", index?, shape? }  200 { tableId, action, index }:
 *        a person overrules the product: pin a learned index or a proposal into the data model, remove a learned or
 *        declared index (a learned one is not learned again for its question), dismiss a proposal; audited
 *        (appStudio/warehouse/speedChange.mts); 404 speed_not_found, 422 speed_pin_partial | speed_not_removable
 *
 * A question shape names columns and the kind of each condition, never a value. Both answer 409 with
 * the warehouse gate's code when the warehouse is not available.
 */

import { createRequire } from 'node:module';
import type { QuestionLogStore } from '../stores/studioAppData/questionLog.mts';
import type { SpeedChangeInput } from '../appStudio/warehouse/speedChange.mts';
import { ModelParams, defaultDeps, defaultGates, idOf, owned, userIdOf, type Handler, type LimiterName, type WarehouseRouteDeps } from './studioWarehouse.mts';

const nodeRequire = createRequire(import.meta.url);
const express = nodeRequire('express') as typeof import('express');
const { validate } = nodeRequire('../core/http/validate.js') as { validate: (schemas: Record<string, unknown>) => Handler };
const { bodyOf, z } = nodeRequire('../core/http/schemaParts.js') as typeof import('../core/http/schemaParts.js');

const ACTION_TEXT = 'action is "pin" (keep the index in the data model), "remove" (take it away) or "dismiss" (a proposal goes).';
const INDEX_TEXT = 'index is the name of an index of the table, as the Speed panel lists it.';
const SHAPE_TEXT = 'shape is the id of a question shape of the Speed panel (a proposal or a slow question).';
const SpeedChangeBody = bodyOf({
    action: z.enum(['pin', 'remove', 'dismiss'], { error: ACTION_TEXT }),
    index: idOf(INDEX_TEXT).optional(),
    shape: idOf(SHAPE_TEXT).optional(),
}, 'A change in the Speed panel').refine((b) => b.index !== undefined || b.shape !== undefined, { message: 'Send index or shape.' });

export type SpeedRouteDeps = WarehouseRouteDeps & {
    /** The question log and the speed decisions (stores/studioAppData/questionLog.mts); the real store without it. */
    speedStore?: Pick<QuestionLogStore, 'shapesOf' | 'decisionsOf' | 'putDecision'>;
};

type QuestionLogModule = typeof import('../stores/studioAppData/questionLog.mts');

/** The router, with its gates and work injectable for a test (`gates` stands for every route's). */
export function warehouseSpeedRouter({ deps = defaultDeps(), gates }: { deps?: SpeedRouteDeps; gates?: Handler[] } = {}) {
    const app = express.Router();
    const gated = (limiter: LimiterName): Handler[] => gates ?? defaultGates(limiter);
    const json = express.json({ limit: '1mb' });
    const md = deps.modelDeps;
    const speed = () => ({ store: deps.speedStore ?? (nodeRequire('../stores/studioAppData/questionLog.mts') as QuestionLogModule).questionLogStore() });
    app.get('/:id/warehouse/models/:tableId/speed', ...gated('read'), validate({ params: ModelParams }),
        owned(deps, async (a, req, res) => {
            const view = nodeRequire('../appStudio/warehouse/modelSpeed.mts') as typeof import('../appStudio/warehouse/modelSpeed.mts');
            res.json(await view.modelSpeedView(a, String(req.params.tableId), md, speed()));
        }));
    app.post('/:id/warehouse/models/:tableId/speed', ...gated('change'), json, validate({ params: ModelParams, body: SpeedChangeBody }),
        owned(deps, async (a, req, res) => {
            const change = nodeRequire('../appStudio/warehouse/speedChange.mts') as typeof import('../appStudio/warehouse/speedChange.mts');
            const names = nodeRequire('../appStudio/warehouse/summaryCreate.mts') as typeof import('../appStudio/warehouse/summaryCreate.mts');
            const { personLocale } = nodeRequire('../i18n/personLocale.mts') as typeof import('../i18n/personLocale.mts');
            const words = await names.summaryWordsFor(await personLocale(req, userIdOf(req)));
            res.json(await change.changeSpeed(a, String(req.params.tableId), req.body as SpeedChangeInput, userIdOf(req), { model: md, speed: speed(), words }));
        }));
    return app;
}

export const studioWarehouseSpeedRouter = warehouseSpeedRouter();
