/**
 * Which tables of the app a code component's binding or query may read, so the inspector offers
 * only those (the server's check: appStudio/validate/codeComponentChecks.mts):
 *
 *   never a raw table (the warehouse's: code never reads one)
 *   a shape `{ table }`   only that table (by id)
 *   a shape `{ fields }`  only a table with every declared field, of that type (`id` always is;
 *                         a field declared `json` takes any type)
 *   no shape              every other table
 */

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => v !== null && typeof v === 'object' && !Array.isArray(v);

/** A table as the editor lists it (bi/useAppTables.ts): its id, key, layer and field types. */
export interface ListedTable { id: string; key: string; layer?: unknown; fields?: Array<{ key: string; type?: string }> }

/** A field type of the data model as a shape type (server codeComponentChecks.mts SHAPE_OF_FIELD). */
const SHAPE_OF_FIELD: Readonly<Record<string, string>> = Object.freeze({
    text: 'string', richtext: 'string', select: 'string', user: 'string', relation: 'string',
    number: 'number', autonumber: 'number', rollup: 'number',
    bool: 'boolean', date: 'date', datetime: 'date', multiselect: 'string[]',
});

function hasFields(table: ListedTable, fields: Obj): boolean {
    const have = new Map((table.fields ?? []).map((f) => [f.key, SHAPE_OF_FIELD[String(f.type)] ?? 'json']));
    return Object.entries(fields).every(([name, type]) => {
        if (name === 'id') return true;
        const got = have.get(name);
        return got !== undefined && (type === 'json' || got === type);
    });
}

/** Whether a code component whose binding or query has `shape` may read `table`. */
export function tableFitsShape(table: ListedTable, shape: unknown): boolean {
    if (table.layer === 'raw') return false;
    if (!isObj(shape)) return true;
    // The server compares the bound id with the declared table, and the picker binds by id.
    if (typeof shape.table === 'string') return table.id === shape.table;
    return isObj(shape.fields) ? hasFields(table, shape.fields) : true;
}
