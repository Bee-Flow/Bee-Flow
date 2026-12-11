/**
 * App Studio validator: a table in a warehouse layer (a raw table) is written by its load and read by
 * the app's owner only, so no screen, form or step of the app may name it. validate.js spreads
 * `layerCtx` into its context; refs.js asks `layerTableFinding` for a table reference it resolved.
 */

type Obj = Record<string, unknown>;
type Finding = { code: string; severity: string; path: string; message: string; hint: string };

const isObject = (v: unknown): v is Obj => v !== null && typeof v === 'object' && !Array.isArray(v);

/** The ids of the tables in a layer, for the validation context. */
export function layerCtx(dataModel: unknown): { dataLayerTables: Set<string> } {
    const tables = isObject(dataModel) && Array.isArray(dataModel.tables) ? dataModel.tables : [];
    const ids = tables.filter((t): t is Obj => isObject(t) && typeof t.layer === 'string' && t.layer !== '' && typeof t.id === 'string');
    return { dataLayerTables: new Set(ids.map((t) => t.id as string)) };
}

/** The finding for a reference to a table in a layer, or null for any other table. */
export function layerTableFinding(
    tableId: string, path: string, ctx: { dataLayerTables?: Set<string> }, label: string | undefined, codePrefix: string,
): Finding | null {
    if (!ctx.dataLayerTables?.has(tableId)) return null;
    return {
        code: `${codePrefix}.layer_table`, severity: 'error', path,
        message: `${label || 'Data reference'} references table ${JSON.stringify(tableId)}, a raw table: only its load writes it and only the owner reads it, so no screen, form or step of the app can use it.`,
        hint: 'Use an app table instead.',
    };
}
