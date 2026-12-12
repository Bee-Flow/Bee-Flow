/**
 * Data engine: the warehouse words of the data model, and the data model version they need.
 *
 * A table can be in a LAYER (`table.layer`). Absent: an ordinary app table, as before. `raw`: a
 * table only its load run writes, readable by the owner only, never bound to a screen. Its rows
 * come from a source: a connector with a `load` block (`model.connectors[].load`) that names the
 * raw table as its `target`. `subjectFields` (on any table) lists the fields that identify a
 * person, so an erase request can find that person's rows in every copy. `notPersonal` (on any
 * table) lists the fields a person decided hold no personal data, after the scan proposed them: the
 * register of personal data no longer proposes them, and nothing else reads it.
 *
 * Each word raises the data model version a model needs (vocabularySince.js DATA_MODEL_VERSION):
 * a model is stored with the LOWEST version its words need, so a model without them keeps
 * version 1 and an older installation still reads it. A model that uses them says 2, and an
 * installation that reads up to 1 refuses it before anything is written (modelVersion.mts).
 *
 * Every raw table carries RAW_SYSTEM_COLUMNS beside the five system columns of every table
 * (ddl.js). Their names start with an underscore, which no field key can (KEY_RE), so they never
 * collide with a field. The warehouse's own tables in the app's schema (`_bf_load_state`,
 * `_bf_rejects`, `_bf_suppressed`, …) start the same way for the same reason.
 *
 * LAYER: core/, literals only.
 */

/**
 * The layers a table can be in. `raw`: filled by its load run, the owner's alone. `model`: filled by
 * its refresh from a recipe (`table.recipe`) over raw tables of the same app; read like an app
 * table, under the viewer's role and row rules, and written by nothing else.
 */
export const TABLE_LAYERS: readonly string[] = Object.freeze(['raw', 'model']);

/** The columns every raw table has beside id, created_at, updated_at, created_by and org_id. */
export const RAW_SYSTEM_COLUMNS: readonly string[] = Object.freeze([
    '_bf_key', '_bf_hash', '_bf_run', '_bf_version', '_bf_deleted_at', '_bf_row',
]);

/** How a load run reads its source. `push`: the source sends its rows to the inbox of the source (warehouse/inbox.mts). */
export const LOAD_STRATEGIES: readonly string[] = Object.freeze(['full', 'incremental', 'append', 'push']);
/**
 * What a load run does with rows the source no longer has: nothing, mark the rows a full read did
 * not see (`reconcile`), or mark the rows the source itself marks as deleted in a field of its own
 * (`tombstoneField`, with `load.tombstone: { field, values? }`).
 */
export const LOAD_DELETES: readonly string[] = Object.freeze(['none', 'reconcile', 'tombstoneField']);
/** How a source pages its answer. */
export const LOAD_PAGING_KINDS: readonly string[] = Object.freeze(['link', 'cursor', 'offset', 'page']);
/** What a cursor field holds. */
export const LOAD_CURSOR_KINDS: readonly string[] = Object.freeze(['timestamp', 'number', 'text']);
/**
 * The connector kinds a load block may sit on. A `file` source exists only as a source (it has no
 * other use), so do `database` (a table or view of a database the owner connected) and `push` (rows
 * a system sends to the source's inbox).
 */
export const LOAD_CONNECTOR_KINDS: readonly string[] = Object.freeze(['rest', 'integration_tool', 'file', 'database', 'push']);
/** The database engines a `database` source reads, and what a push source's version compares as. */
export const DATABASE_ENGINES: readonly string[] = Object.freeze(['postgres', 'firebird']);
export const VERSION_KINDS: readonly string[] = Object.freeze(['number', 'timestamp', 'text']);
/** Field types a raw table holds: the values as the source gave them, nothing the server computes. */
export const RAW_FIELD_TYPES: readonly string[] = Object.freeze([
    'text', 'richtext', 'number', 'date', 'datetime', 'bool', 'select', 'multiselect', 'json',
]);
/** The most key fields a load block names. */
export const MAX_LOAD_KEY_FIELDS = 8;

/**
 * Where each word sits and the data model version it needs. The words of model tables: `recipe`
 * (the steps that fill it), `keys` (the field sets that identify one of its rows), `checks` and
 * `freshness`, `history` and `bridge` (on a model table, dataModel/modelTimeValidate.mts), and `number` on a field (`{ scale }`: a fixed number of decimals).
 * A word the server does not act on yet is refused by the validator (dataModel/warehouseValidate.mts),
 * never ignored: `checks`, `freshness` and `number` are named here so a model that holds them needs
 * this version, and an installation that reads an older one refuses it.
 */
export const WAREHOUSE_WORDS: Readonly<Record<string, { where: 'table' | 'connector' | 'field'; modelVersion: number }>> = Object.freeze({
    layer: Object.freeze({ where: 'table', modelVersion: 2 }),
    subjectFields: Object.freeze({ where: 'table', modelVersion: 2 }),
    notPersonal: Object.freeze({ where: 'table', modelVersion: 2 }),
    load: Object.freeze({ where: 'connector', modelVersion: 2 }),
    recipe: Object.freeze({ where: 'table', modelVersion: 2 }),
    keys: Object.freeze({ where: 'table', modelVersion: 2 }),
    checks: Object.freeze({ where: 'table', modelVersion: 2 }),
    freshness: Object.freeze({ where: 'table', modelVersion: 2 }),
    number: Object.freeze({ where: 'field', modelVersion: 2 }),
    history: Object.freeze({ where: 'table', modelVersion: 2 }),
    bridge: Object.freeze({ where: 'table', modelVersion: 2 }),
});

/** How a refresh fills a model table. `full`: built whole next to the live one, then swapped in. `merge` and `append` come later. */
export const MODEL_MATERIALIZE: readonly string[] = Object.freeze(['full']);
/** When a model table refreshes: by hand, or after a load of a table it reads changed rows. */
export const MODEL_REFRESH: readonly string[] = Object.freeze(['manual', 'after_upstream']);
/** The field types a model table holds: plain values, like a raw table (no relation, computed or linked field). */
export const MODEL_FIELD_TYPES: readonly string[] = RAW_FIELD_TYPES;

/** The name of the table a refresh fills before the swap (`tbl_` + 6 hex keeps it far below 63 bytes). */
export function nextTableName(tableId: string): string {
    return `_bf_next_${tableId}`;
}

/** The table that keeps the history of a table of things (appStudio/warehouse/modelHistory.mts). */
export function historyTableName(tableId: string): string {
    return `_bf_hist_${tableId}`;
}

/** The name the live table has for the moment of the swap, before it is dropped. */
export function oldTableName(tableId: string): string {
    return `_bf_old_${tableId}`;
}

/** True for a table in the model layer. */
export function isModelTable(table: unknown): boolean {
    return isObject(table) && table.layer === 'model';
}

type Obj = Record<string, unknown>;
const isObject = (v: unknown): v is Obj => v !== null && typeof v === 'object' && !Array.isArray(v);

/** True for a table in the raw layer. */
export function isRawTable(table: unknown): boolean {
    return isObject(table) && table.layer === 'raw';
}

/**
 * The column definitions (ddl.js) of the load columns, in RAW_SYSTEM_COLUMNS order: the source's
 * (composite) key as one text, the hash of the mapped values, the run that last changed the row,
 * the source's version of the row, the time the source deleted it (a tombstone), and its row
 * number in a file source.
 */
const RAW_COLUMN_DEFS: readonly string[] = Object.freeze([
    '"_bf_key" TEXT NOT NULL UNIQUE',
    '"_bf_hash" TEXT NOT NULL',
    '"_bf_run" BIGINT NOT NULL',
    '"_bf_version" TEXT',
    '"_bf_deleted_at" TIMESTAMPTZ',
    '"_bf_row" BIGINT',
]);

/** The load columns a table adds to its CREATE TABLE: a raw table's, on Postgres only (the layers are). */
export function rawColumnDefs(table: unknown, dialect: string): string[] {
    return dialect === 'pg' && isRawTable(table) ? [...RAW_COLUMN_DEFS] : [];
}

/** The name of a raw table's load-order index (rawIndexDefs). */
export function loadIndexName(tableId: string): string {
    return `ix_${tableId}_load`;
}

/**
 * The indexes a raw table adds after its CREATE TABLE, on Postgres only. A raw table reads in load
 * order when no sort is asked (queryCompilerOrder.mts loadOrder: the file row, empty last, then id):
 * an index in that order, so a page of a large raw table reads the index instead of sorting it all.
 */
export function rawIndexDefs(table: unknown, dialect: string, qi: (name: string) => string): string[] {
    if (dialect !== 'pg' || !isRawTable(table)) return [];
    const t = table as Obj;
    return [`CREATE INDEX IF NOT EXISTS ${qi(loadIndexName(String(t.id)))} ON ${qi(String(t['key']))} (("_bf_row" IS NULL), "_bf_row" ASC, "id" ASC)`];
}

/** True for a table in any warehouse layer. */
export function isLayerTable(table: unknown): boolean {
    return isObject(table) && typeof table.layer === 'string' && table.layer !== '';
}

/** The connectors of a model that carry a load block (the sources of raw tables). */
export function loadSources(model: unknown): Obj[] {
    const conns = isObject(model) && Array.isArray(model.connectors) ? model.connectors : [];
    return conns.filter((c): c is Obj => isObject(c) && isObject(c.load));
}

/** The lowest data model version the words of `model` need (1 for a model without them). */
export function modelVersionNeeded(model: unknown): number {
    if (!isObject(model)) return 1;
    let need = 1;
    const tables = Array.isArray(model.tables) ? model.tables : [];
    for (const t of tables) {
        if (!isObject(t)) continue;
        for (const [word, mark] of Object.entries(WAREHOUSE_WORDS)) {
            if (mark.where === 'table' && t[word] !== undefined && t[word] !== null) need = Math.max(need, mark.modelVersion);
            if (mark.where !== 'field' || !Array.isArray(t.fields)) continue;
            if (t.fields.some((f) => isObject(f) && f[word] !== undefined && f[word] !== null)) need = Math.max(need, mark.modelVersion);
        }
    }
    if (loadSources(model).length) need = Math.max(need, WAREHOUSE_WORDS.load.modelVersion);
    return need;
}

/** `model` with its version raised to what its words need; a higher version stays as it is. */
export function withNeededVersion<T>(model: T): T {
    const needed = modelVersionNeeded(model);
    if (needed <= 1 || !isObject(model) || Number(model.modelVersion) >= needed) return model;
    return { ...model, modelVersion: needed };
}

/** True when the model uses a warehouse word. */
export function usesWarehouseWords(model: unknown): boolean {
    return modelVersionNeeded(model) > 1;
}
