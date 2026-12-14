/**
 * Rows of a warehouse layer and the AI model. A raw table holds what a source delivered, people's
 * data included, and is read by the app's owner only; the builder's tools and an AI step's lookup
 * run as the owner, so the access filter alone would hand its rows over. Every reader whose
 * answer reaches the model asks here first:
 *
 *   app_query_data      the builder chat and MCP (builderTools/dataTools.js): a raw table's rows
 *                       go MASKED and capped through aiDataPayload.mts (person columns as a
 *                       profile, STUDIO_WH_AI_ROWS rows, the Privacy Shield, the frame). A saved
 *                       dataset over a raw table is refused (it groups the values themselves).
 *   app_update_records  refused: a raw table is written by its load run only, and its dry run
 *                       would list the rows (builderTools/updateRecordsTool.mts)
 *   lookup_table        refused: an AI step of a running app never reads the warehouse
 *                       (actionExecutor/aiTableLookup.mts)
 *
 * A model that reads a raw table's fields and row count (app_get_data_model) sees no row.
 */

import { isLayerTable } from '../../core/dataEngine/dataModel/warehouseWords.mts';

export { isLayerTable };

type Obj = Record<string, unknown>;

/** The readers that answer rows of an app table to the model. */
export const AI_ROW_READERS: readonly string[] = Object.freeze(['app_query_data', 'app_update_records', 'lookup_table']);

/** The refusal for a table in a layer, or null for any other table. */
export function layerRowsRefusal(table: unknown): { error: string; _fixHint: string } | null {
    if (!isLayerTable(table)) return null;
    const t = table as Obj;
    const name = String(t.name || t.key || t.id);
    if (t.layer === 'model') {
        return {
            error: `"${name}" is a model table: its refresh writes it, and its rows are not sent to the AI model this way.`,
            _fixHint: 'Read it with app_query_data { tableId } (its personal columns come as a profile), or change its recipe. app_get_data_model shows the model table\'s fields.',
        };
    }
    return {
        error: `"${name}" is a raw table: its rows are loaded from a source and are not sent to the AI model this way.`,
        _fixHint: 'Read it with app_query_data { tableId } (its personal columns come as a profile), or use an app table. app_get_data_model shows the raw table\'s fields and row count.',
    };
}

/** The table of a model by id or key, for a reader that names one indirectly (a saved dataset). */
export function modelTableOf(model: unknown, ref: unknown): Obj | null {
    if (typeof ref !== 'string' || !ref) return null;
    const tables = model && typeof model === 'object' && Array.isArray((model as Obj).tables) ? (model as Obj).tables as unknown[] : [];
    return (tables.find((t) => !!t && typeof t === 'object' && ((t as Obj).id === ref || (t as Obj).key === ref)) as Obj | undefined) ?? null;
}
