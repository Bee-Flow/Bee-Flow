/**
 * THE ONE RULE for a builder (not the owner) and the tables of a warehouse layer, on every read path:
 *
 *   raw table    the owner's alone (`ownerOnlyTable`): a builder's data model has none of them, on
 *                the data routes (routes/studio/appDataBuildRole.js modelFor) and in a builder's turn
 *                of the assistant (builderTools/builderTurnRights.mts); a read that names one is refused
 *   model table  read under the builder's OWN app role and its row rules (`roleFor`, `viewerFor`,
 *                `measureCtx`), never the owner's, although the designer reads app tables as the
 *                owner does: `ctx.layerRole` is that own role, set by the data context for a builder's
 *                designer read and by the assistant's app_query_data in a builder's turn. The rest of
 *                a builder's turn (measures, datasets, lookups) reads a model without any layer table
 *
 * The owner and every person of the app read a layer table under their own role (accessFilter.js:
 * a raw table opens for the owner alone, a model table like an app table).
 */

import { isLayerTable, isRawTable } from '../core/dataEngine/dataModel/warehouseWords.mts';

/** A table only the owner reads at all: a builder's model leaves it out, and a read that names it is refused. */
export function ownerOnlyTable(table: unknown): boolean {
    return isRawTable(table);
}

type Viewer = Record<string, unknown>;
export type LayerCtx = { role?: string | null; layerRole?: string | null; viewer?: Viewer; model?: unknown };

/** The role a read of `table` runs with. */
export function roleFor(ctx: LayerCtx, table: unknown): string | null {
    return (ctx.layerRole !== undefined && isLayerTable(table) ? ctx.layerRole : ctx.role) ?? null;
}

/** The viewer a read of `table` binds its row rules against: the context's, with the role of roleFor. */
export function viewerFor(ctx: LayerCtx, table: unknown): Viewer | undefined {
    return ctx.layerRole !== undefined && isLayerTable(table) ? { ...(ctx.viewer || {}), role: ctx.layerRole } : ctx.viewer;
}

/**
 * A builder's designer read of measures in a model with a table in a layer runs under the builder's
 * own role: a measure may read a model table, which the owner's role would open whole.
 */
export function measureCtx<C extends LayerCtx>(ctx: C): C {
    if (ctx.layerRole === undefined) return ctx;
    const model = ctx.model as { tables?: unknown } | undefined;
    const tables = model && Array.isArray(model.tables) ? model.tables : [];
    if (!tables.some((t) => isLayerTable(t))) return ctx;
    return { ...ctx, role: ctx.layerRole, viewer: { ...(ctx.viewer || {}), role: ctx.layerRole } };
}
