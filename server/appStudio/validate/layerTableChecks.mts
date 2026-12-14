/**
 * App Studio validator: the tables of the warehouse layers. A raw table is written by its load and
 * read by the app's owner only, so no screen, form or step of the app may name it. A model table is
 * read like an app table (a screen may show it) and written by its refresh only, so no form or step
 * may change its rows. validate.js spreads `layerCtx` into its context; refs.js asks
 * `layerTableFinding` for a table reference it resolved and `modelWriteFinding` for one a step writes.
 */

type Obj = Record<string, unknown>;
type Finding = { code: string; severity: string; path: string; message: string; hint: string };

const isObject = (v: unknown): v is Obj => v !== null && typeof v === 'object' && !Array.isArray(v);

/** The ids of the raw tables and of the model tables, for the validation context. */
export function layerCtx(dataModel: unknown): { dataLayerTables: Set<string>; dataModelTables: Set<string> } {
    const tables = isObject(dataModel) && Array.isArray(dataModel.tables) ? dataModel.tables : [];
    const ids = (layer: string) => new Set(tables.filter((t): t is Obj => isObject(t) && t.layer === layer && typeof t.id === 'string').map((t) => t.id as string));
    return { dataLayerTables: ids('raw'), dataModelTables: ids('model') };
}

/** The finding for a reference to a raw table, or null for any other table. */
export function layerTableFinding(
    tableId: string, path: string, ctx: { dataLayerTables?: Set<string> }, label: string | undefined, codePrefix: string,
): Finding | null {
    if (!ctx.dataLayerTables?.has(tableId)) return null;
    return {
        code: `${codePrefix}.layer_table`, severity: 'error', path,
        message: `${label || 'Data reference'} references table ${JSON.stringify(tableId)}, a raw table: only its load writes it and only the owner reads it, so no screen, form or step of the app can use it.`,
        hint: 'Make a model table from it (Data → Models) and use that instead.',
    };
}

/** A step or form that changes rows of a model table: its finding pushed, and true; false for any other table. */
export function refusedModelWrite<C extends { dataModelTables?: Set<string> }>(
    ctx: C, push: (ctx: C, finding: Finding | null) => void, ref: { tableId: string; path: string; label?: string; codePrefix: string },
): boolean {
    const finding = modelWriteFinding(ref.tableId, ref.path, ctx, ref.label, ref.codePrefix);
    if (finding) push(ctx, finding);
    return !!finding;
}

/** The finding for a step or form that changes rows of a model table, or null for any other table. */
export function modelWriteFinding(
    tableId: string, path: string, ctx: { dataModelTables?: Set<string> }, label: string | undefined, codePrefix: string,
): Finding | null {
    if (!ctx.dataModelTables?.has(tableId)) return null;
    return {
        code: `${codePrefix}.model_table_read_only`, severity: 'error', path,
        message: `${label || 'This step'} changes rows in table ${JSON.stringify(tableId)}, a model table: only its refresh writes it.`,
        hint: 'Change its recipe, or write to an app table.',
    };
}
