/**
 * The table app_set_mailbox_import creates from an attached file (createTable: true): one field per
 * column with the type the file sample detected (appStudio/columnTypeDetect.mts), with the name and
 * kind the call overrides, and the column mapping the import needs. The same table the editor's
 * "Create a table from this file" builds, so the builder and the person get one answer.
 */

import { COLUMN_KINDS, fieldOfKind, type ColumnKind, type DetectedColumn } from '../columnTypeDetect.mts';

type Obj = Record<string, unknown>;
type Model = { tables?: Array<{ key?: string } & Obj> };

export type TableOverrides = {
    /** The table's name; default from the file or sheet name. */
    tableName?: unknown;
    /** { "<column in the file>": "<kind>" } for columns whose detected kind is wrong. */
    columnKinds?: unknown;
    /** { "<column in the file>": "<field name>" } to rename fields. */
    columnNames?: unknown;
    /** Columns of the file that get no field. */
    skipColumns?: unknown;
};

export type BuiltTable = {
    table: { id: string; key: string; name: string; fields: Array<Obj> };
    columns: Record<string, string>;
};

const isObject = (v: unknown): v is Obj => v !== null && typeof v === 'object' && !Array.isArray(v);
const lower = (s: unknown) => String(s ?? '').trim().toLowerCase();

/** A value of an override map by column header, any case. */
function byHeader(map: unknown, header: string): unknown {
    if (!isObject(map)) return undefined;
    const hit = Object.keys(map).find((k) => lower(k) === lower(header));
    return hit === undefined ? undefined : map[hit];
}

/** A table key from a name: lower case letters, digits and underscores, unique in the model. */
function tableKey(model: Model, name: string): string {
    let base = '';
    for (const ch of name.normalize('NFKD').toLowerCase()) {
        const c = ch.codePointAt(0) ?? 0;
        if ((c >= 97 && c <= 122) || (c >= 48 && c <= 57)) base += ch;
        else if (!base.endsWith('_')) base += '_';
    }
    base = base.replace(/^_+|_+$/g, '').slice(0, 50);
    if (!base || base[0] < 'a' || base[0] > 'z') base = `imported_${base}`.replace(/_+$/, '');
    const taken = new Set((model.tables || []).map((t) => t.key));
    let key = base;
    for (let n = 2; taken.has(key); n += 1) key = `${base}_${n}`;
    return key;
}

/** Every override that names a kind that does not exist, as a sentence. */
export function overrideErrors(overrides: TableOverrides): string[] {
    const out: string[] = [];
    if (overrides.columnKinds !== undefined && !isObject(overrides.columnKinds)) out.push('columnKinds must map column names to kinds');
    for (const [column, kind] of Object.entries(isObject(overrides.columnKinds) ? overrides.columnKinds : {})) {
        if (!(COLUMN_KINDS as readonly string[]).includes(String(kind))) out.push(`columnKinds.${column}: "${String(kind)}" is not one of ${COLUMN_KINDS.join(', ')}`);
    }
    if (overrides.skipColumns !== undefined && !Array.isArray(overrides.skipColumns)) out.push('skipColumns must list column names');
    return out;
}

/** The field one detected column becomes, with the overrides applied. */
function fieldOf(column: DetectedColumn, overrides: TableOverrides): Obj {
    const kind = byHeader(overrides.columnKinds, column.header) as ColumnKind | undefined;
    const name = byHeader(overrides.columnNames, column.header);
    const field = kind && kind !== column.kind
        ? fieldOfKind(kind, { currency: column.field.display?.currency, options: column.choiceOptions })
        : column.field;
    return { key: column.key, name: typeof name === 'string' && name.trim() ? name.trim() : column.name, ...field };
}

/** The table a file sample proposes, with the overrides applied, and the import's column mapping. */
export function tableFromSample(columns: DetectedColumn[], proposedName: string, overrides: TableOverrides, model: Model, newTableId: () => string): BuiltTable {
    const skip = new Set((Array.isArray(overrides.skipColumns) ? overrides.skipColumns : []).map(lower));
    const kept = columns.filter((c) => c.header && !skip.has(lower(c.header)));
    const name = typeof overrides.tableName === 'string' && overrides.tableName.trim() ? overrides.tableName.trim().slice(0, 100) : proposedName;
    return {
        table: { id: newTableId(), key: tableKey(model, name), name, fields: kept.map((c) => fieldOf(c, overrides)) },
        columns: Object.fromEntries(kept.map((c) => [c.key, c.header])),
    };
}
