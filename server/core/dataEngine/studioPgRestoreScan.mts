/**
 * Restoring the stored computed fields a move turned into plain fields: what the SQLite backup
 * says they were (studioPgRestoreComputed.mts applies it).
 *
 * The move of v2026.12.08.1 turned a stored computed field Postgres refused into the plain field
 * of its result type (studioPgMigrationSchema.mts plainFieldOf) and kept the app's SQLite file as
 * the backup of the moment of the move. In that file the field is still a generated column: its
 * expression is in the table's CREATE TABLE text (sqlite_master.sql) exactly as the model had it
 * (ddl.js writes it verbatim), and its declared type is the field's result type.
 *
 * A field is restored only when the model still has, under the same table and field key, the
 * plain field plainFieldOf would have made of it. Anything else (the field is gone, already
 * computed, or the owner changed it since) is left as it is and said so.
 */

import { physicalTables, plainFieldOf } from './studioPgMigrationSchema.mts';
import type { DataModel, ModelField, ModelTable } from './studioPgMigrationSchema.mts';
import type { SqliteDb } from './studioPgMigrationCopy.mts';

export type ComputedType = 'integer' | 'number' | 'text';

/** A generated column of the backup. */
export type GeneratedColumn = { table: string; column: string; declaredType: string; expr: string };

/** A plain field that is restored as the stored computed field it was. */
export type Restorable = {
    table: string; tableId: string; field: string; fieldId: string;
    computedType: ComputedType;
    after: ModelField;
};

/** A generated column of the backup whose field is not restored, and why (a fixed sentence). */
export type LeftAlone = { table: string; field: string; reason: string };

/** The result type of a stored computed field from its column's declared type in SQLite. */
export function computedTypeOf(declared: string): ComputedType {
    const t = String(declared || '').toUpperCase();
    if (t.includes('INT')) return 'integer';
    if (t.includes('REAL') || t.includes('NUMERIC') || t.includes('FLOA') || t.includes('DOUB') || t.includes('DEC')) return 'number';
    return 'text';
}

const QUOTES: Record<string, string> = { '"': '"', "'": "'", '`': '`', '[': ']' };

/** The index just past the quoted text that opens at `at` (a doubled closing quote is part of it). */
function skipQuoted(sql: string, at: number): number {
    const close = QUOTES[sql[at]];
    let i = at + 1;
    while (i < sql.length) {
        if (sql[i] === close) {
            if (close !== ']' && sql[i + 1] === close) { i += 2; continue; }
            return i + 1;
        }
        i++;
    }
    return sql.length;
}

/** The index of the parenthesis that closes the one at `open`, or -1. */
function closingParen(sql: string, open: number): number {
    let depth = 0;
    for (let i = open; i < sql.length;) {
        const ch = sql[i];
        if (QUOTES[ch]) { i = skipQuoted(sql, i); continue; }
        if (ch === '(') depth++;
        else if (ch === ')' && --depth === 0) return i;
        i++;
    }
    return -1;
}

/** The parts of `text` between the commas outside parentheses and quotes. */
function splitTopLevel(text: string): string[] {
    const parts: string[] = [];
    let start = 0;
    for (let i = 0; i < text.length;) {
        const ch = text[i];
        if (QUOTES[ch]) { i = skipQuoted(text, i); continue; }
        if (ch === '(') { const end = closingParen(text, i); i = end < 0 ? text.length : end + 1; continue; }
        if (ch === ',') { parts.push(text.slice(start, i)); start = i + 1; }
        i++;
    }
    parts.push(text.slice(start));
    return parts;
}

/** The name a column definition starts with, unquoted; and where the rest of it starts. */
function columnName(def: string): { name: string; rest: number } {
    const lead = def.length - def.trimStart().length;
    const ch = def[lead];
    if (QUOTES[ch]) {
        const end = skipQuoted(def, lead);
        const close = QUOTES[ch];
        return { name: def.slice(lead + 1, end - 1).split(close + close).join(close), rest: end };
    }
    let end = lead;
    while (end < def.length && !/\s|\(/.test(def[end])) end++;
    return { name: def.slice(lead, end), rest: end };
}

const isWordChar = (ch: string | undefined): boolean => !!ch && /[A-Za-z0-9_]/.test(ch);

/** The expression of `AS ( … )` in one column definition (after its name), or null. */
function generatedExprOfDef(def: string, from: number): string | null {
    for (let i = from; i < def.length;) {
        const ch = def[i];
        if (QUOTES[ch]) { i = skipQuoted(def, i); continue; }
        if (ch === '(') { const end = closingParen(def, i); i = end < 0 ? def.length : end + 1; continue; }
        const isAs = (ch === 'A' || ch === 'a') && (def[i + 1] === 'S' || def[i + 1] === 's') && !isWordChar(def[i - 1]) && !isWordChar(def[i + 2]);
        if (isAs) {
            let open = i + 2;
            while (open < def.length && /\s/.test(def[open])) open++;
            if (def[open] !== '(') return null;
            const close = closingParen(def, open);
            return close < 0 ? null : def.slice(open + 1, close).trim();
        }
        i++;
    }
    return null;
}

/** The expression of the generated column `column` in a CREATE TABLE text, as written; null when it has none. */
export function generatedExpr(createSql: string, column: string): string | null {
    const open = createSql.indexOf('(');
    const close = open < 0 ? -1 : closingParen(createSql, open);
    if (close < 0) return null;
    for (const def of splitTopLevel(createSql.slice(open + 1, close))) {
        const { name, rest } = columnName(def);
        if (name === column) return generatedExprOfDef(def, rest);
    }
    return null;
}

/** Every generated column (virtual or stored) of the backup's tables, with its expression and declared type. */
export function readGeneratedColumns(db: SqliteDb): GeneratedColumn[] {
    const tables = db.prepare("SELECT name, sql FROM sqlite_master WHERE type = 'table' AND sql IS NOT NULL ORDER BY name").all();
    const out: GeneratedColumn[] = [];
    for (const t of tables) {
        const table = String(t.name);
        const sql = String(t.sql);
        // table_xinfo marks a generated column hidden 2 (virtual) or 3 (stored).
        const cols = db.prepare('SELECT name, type, hidden FROM pragma_table_xinfo(?)').all(table);
        for (const c of cols) {
            if (Number(c.hidden) !== 2 && Number(c.hidden) !== 3) continue;
            const expr = generatedExpr(sql, String(c.name));
            if (expr) out.push({ table, column: String(c.name), declaredType: String(c.type || ''), expr });
        }
    }
    return out;
}

/** Is `field` the plain field the move made of a stored computed field of result type `type`? */
function isDemotedAs(field: ModelField, type: ComputedType): boolean {
    if (field.type === 'computed') return false;
    const plain = plainFieldOf({ id: field.id, key: field.key, type: 'computed', computed: { type, stored: true } });
    return field.type === plain.type && (field.subtype ?? null) === (plain.subtype ?? null);
}

/** The stored computed field `field` was: its id, key, name and other settings kept, without the subtype the move gave it. */
function restoredField(field: ModelField, type: ComputedType, expr: string): ModelField {
    const { subtype: _subtype, computed: _computed, ...rest } = field;
    return { ...rest, type: 'computed', computed: { type, expr, stored: true } };
}

const LEFT_ALONE = {
    noTable: 'the table is no longer in the data model',
    noField: 'the field is no longer in the table',
    changed: 'the field is not the plain field the move left (it was changed since); left as it is',
} as const;

/** What to restore in `model` from the generated columns of its backup, and what is left alone. */
export function findRestorable(model: DataModel, columns: GeneratedColumn[]): { restorable: Restorable[]; leftAlone: LeftAlone[] } {
    const tables = new Map<string, ModelTable>(physicalTables(model).map((t) => [t.key, t]));
    const restorable: Restorable[] = [];
    const leftAlone: LeftAlone[] = [];
    for (const col of columns) {
        const table = tables.get(col.table);
        const field = table ? (table.fields || []).find((f) => f && f.key === col.column) : undefined;
        if (!table || !field) {
            leftAlone.push({ table: col.table, field: col.column, reason: table ? LEFT_ALONE.noField : LEFT_ALONE.noTable });
            continue;
        }
        // Still (or again) a computed field: nothing was lost.
        if (field.type === 'computed') continue;
        const computedType = computedTypeOf(col.declaredType);
        if (!isDemotedAs(field, computedType)) {
            leftAlone.push({ table: col.table, field: col.column, reason: LEFT_ALONE.changed });
            continue;
        }
        restorable.push({
            table: table.key, tableId: table.id, field: field.key, fieldId: field.id, computedType,
            after: restoredField(field, computedType, col.expr),
        });
    }
    return { restorable, leftAlone };
}

/** `model` with the fields of `list` restored. */
export function withRestored(model: DataModel, list: Restorable[]): DataModel {
    const byId = new Map(list.map((r) => [r.fieldId, r]));
    const tables = (Array.isArray(model.tables) ? model.tables : []).map((t) => ({
        ...t,
        fields: (t.fields || []).map((f) => {
            const r = f ? byId.get(f.id) : undefined;
            return r && r.tableId === t.id ? r.after : f;
        }),
    }));
    return { ...model, tables };
}
