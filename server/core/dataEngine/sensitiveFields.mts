/**
 * Sensitive columns ("gevoelig"): a field of a Studio table or a datatable whose values are stored sealed under the
 * key of the scope the table belongs to (a Studio app `a`, a person `ud`, an organisation `o`), next to a blind index
 * that keeps exact filters working.
 *
 *   field: { id: 'fld_1234', key: 'iban', type: 'text', sensitive: true }
 *   column "iban"            e2.<kid>.<iv>.<ct>            the value, sealed (security/envelope.mts)
 *   column "__bi_fld_1234"   bi1.<base64url>               HMAC-SHA384 of the normalised value (stores/lib/sensitiveEngine.mts)
 *
 * THE COMPILER STAYS KEY-FREE. It never holds a key: where a sealed value or an index belongs it binds a
 * SensitiveParam, and the engine wrapper (stores/lib/sensitiveEngine.mts) swaps each one for the sealed value or the
 * index under the scope's key before the statement runs, and opens sealed values in what comes back. A SensitiveParam
 * that reaches a database driver any other way refuses to be serialised, so a value can never be written in clear by
 * a path that skipped the wrapper.
 *
 * WHAT STILL WORKS ON A SENSITIVE FIELD: writing, reading, `eq` / `neq` / `in` / `notIn` (through the blind index,
 * compared after normalising: Unicode NFC, trimmed, lower case) and `isNull` / `isNotNull`. Sorting, grouping,
 * aggregates, range filters, text search and comparisons with another column are refused with a message that says why:
 * the database only ever sees ciphertext. Read-time and stored computed fields may not read a sensitive field.
 *
 * SWITCHING. The sibling column is named after the field's id, so a rename never touches it. `blindIndex: true` stays
 * on a field once it was ever sensitive (the column exists): while a conversion runs either way, an exact filter
 * matches a row in either form, and a write to a field that is no longer sensitive clears its stale index.
 */

import { createRequire } from 'node:module';

const nodeRequire = createRequire(import.meta.url);
// Loaded on use: the compiler and the DDL both require this module, so a top-level require would close a cycle.
type CompileErrorClass = new (message: string) => Error;
const CompileError = function (this: unknown, message: string): Error {
    const Real = (nodeRequire('./queryCompilerCore') as { CompileError: CompileErrorClass }).CompileError;
    return new Real(message);
} as unknown as CompileErrorClass;
/** Identifier quoting, the same as queryCompilerCore.qi. */
const qi = (name: string): string => '"' + String(name).replace(/"/g, '""') + '"';

export interface SensitiveField {
    id?: string | null;
    key?: string;
    type?: string;
    sensitive?: boolean;
    blindIndex?: boolean;
    unique?: boolean;
    computed?: { expr?: unknown; [k: string]: unknown } | null;
}

/** The field types whose values are text in both dialects, so a sealed value fits the same column. */
export const SENSITIVE_TYPES: readonly string[] = Object.freeze(['text', 'richtext', 'select', 'multiselect', 'json']);
/** How many key versions an exact filter looks under (the active one first). */
export const INDEX_SLOTS = 4;
const SIBLING_PREFIX = '__bi_';
const MAX_IDENTIFIER = 63;

export function isSensitive(field: SensitiveField | null | undefined): boolean {
    return !!field && field.sensitive === true;
}

/** Has this field a blind-index column (it is sensitive now, or was, and a conversion may still be running)? */
export function hasBlindIndex(field: SensitiveField | null | undefined): boolean {
    return !!field && (field.sensitive === true || field.blindIndex === true) && typeof field.id === 'string' && !!field.id;
}

/** The blind-index column of a field. Starts with `__`, which no field key can (KEY_RE), so it never collides. */
export function blindIndexColumn(field: SensitiveField): string {
    return SIBLING_PREFIX + String(field.id);
}

export function isBlindIndexColumn(name: string): boolean {
    return name.startsWith(SIBLING_PREFIX);
}

/** A value the engine wrapper seals (`seal`) or indexes (`index`, under key version `slot`) before the statement runs. */
export class SensitiveParam {
    readonly kind: 'seal' | 'index';
    readonly field: string;
    readonly value: string;
    readonly slot: number;
    constructor(kind: 'seal' | 'index', field: string, value: string, slot = 0) {
        this.kind = kind;
        this.field = field;
        this.value = value;
        this.slot = slot;
    }
    toJSON(): never {
        throw new Error(`the sensitive field "${this.field}" reached the database without being sealed`);
    }
    toString(): never {
        return this.toJSON();
    }
}

export function isSensitiveParam(value: unknown): value is SensitiveParam {
    return value instanceof SensitiveParam;
}

/** The text a value is indexed as: exact filters compare after this. */
export function normaliseForIndex(value: unknown): string {
    return String(value).normalize('NFC').trim().toLowerCase();
}

/**
 * The columns and values one written field becomes. `coerced` is the value as the compiler would bind it in clear
 * (coerceValue). A sensitive field: the sealed value and its index. A field that was sensitive: the value in clear and
 * its stale index cleared. Any other field: itself.
 */
export function writeColumns(field: SensitiveField, coerced: unknown): Array<[string, unknown]> {
    const key = String(field.key);
    if (isSensitive(field)) {
        if (!hasBlindIndex(field)) throw new CompileError(`field "${key}" is sensitive but has no id; save the table again`);
        if (coerced === null || coerced === undefined) return [[key, null], [blindIndexColumn(field), null]];
        const text = String(coerced);
        return [[key, new SensitiveParam('seal', key, text)], [blindIndexColumn(field), new SensitiveParam('index', key, text)]];
    }
    if (hasBlindIndex(field)) return [[key, coerced], [blindIndexColumn(field), null]];
    return [[key, coerced]];
}

/** Why a sensitive field cannot be used this way (sort, group, aggregate, search, compare). */
export function refusalFor(field: SensitiveField, use: string): Error {
    return new CompileError(`field "${field.key}" is sensitive: it is stored encrypted, so it cannot be used to ${use}. Filter it with eq, neq, in, notIn, isNull or isNotNull`);
}

type Out = { sql: string[]; params: unknown[] };
type Clause = { op?: unknown; value?: unknown; otherField?: unknown };

const EXACT_OPS = new Set(['eq', 'neq', 'in', 'notIn', 'isNull', 'isNotNull']);

function indexSlots(key: string, value: unknown): SensitiveParam[] {
    const text = String(value);
    return Array.from({ length: INDEX_SLOTS }, (_v, slot) => new SensitiveParam('index', key, text, slot));
}

function scalarOf(value: unknown): string | number {
    if (typeof value === 'string' || typeof value === 'number') return value;
    if (typeof value === 'boolean') return String(value);
    throw new CompileError('filter value must be a string, number, boolean or null');
}

/** `(value matches)` for one or more values, in either form (sealed with an index, or still in clear). */
function matchSql(field: SensitiveField, values: unknown[], out: Out): string {
    const key = String(field.key);
    const col = qi(key);
    const bi = qi(blindIndexColumn(field));
    const plain = values.map(scalarOf);
    const slots = plain.flatMap((v) => indexSlots(key, v));
    const holes = (n: number): string => Array.from({ length: n }, () => '?').join(', ');
    if (isSensitive(field)) {
        out.params.push(...slots, ...plain);
        return `(${bi} IN (${holes(slots.length)}) OR (${bi} IS NULL AND ${col} IN (${holes(plain.length)})))`;
    }
    // No longer sensitive: the rows the conversion has not reached yet are still sealed, with their index.
    out.params.push(...plain, ...slots);
    return `(${col} IN (${holes(plain.length)}) OR ${bi} IN (${holes(slots.length)}))`;
}

/**
 * A filter clause on a field with a blind index. Returns false when the field has none (the ordinary path applies).
 * A field that is sensitive takes the exact operators only; one that was (a conversion back may still be running)
 * takes every operator, and its exact ones also match the rows that are still sealed.
 */
export function compileSensitiveFilter(field: SensitiveField | undefined, clause: Clause, out: Out, dialect: string): boolean {
    if (!field || !hasBlindIndex(field)) return false;
    const op = String(clause.op);
    if (clause.otherField !== undefined && clause.otherField !== null) {
        if (isSensitive(field)) throw refusalFor(field, 'compare it with another column');
        return false;
    }
    if (!EXACT_OPS.has(op)) {
        if (isSensitive(field)) throw refusalFor(field, `filter it with ${op}`);
        return false;
    }
    const col = qi(String(field.key));
    const no = dialect === 'pg' ? 'FALSE' : '0';
    const yes = dialect === 'pg' ? 'TRUE' : '1';
    switch (op) {
        case 'isNull': out.sql.push(`${col} IS NULL`); return true;
        case 'isNotNull': out.sql.push(`${col} IS NOT NULL`); return true;
        case 'eq': out.sql.push(matchSql(field, [clause.value], out)); return true;
        case 'neq': out.sql.push(`(${col} IS NOT NULL AND NOT ${matchSql(field, [clause.value], out)})`); return true;
        default: {
            if (!Array.isArray(clause.value)) throw new CompileError(`${op} needs a list of values, not ${typeof clause.value}`);
            if (clause.value.length === 0) { out.sql.push(op === 'in' ? no : yes); return true; }
            const match = matchSql(field, clause.value, out);
            out.sql.push(op === 'in' ? match : `(${col} IS NULL OR NOT ${match})`);
            return true;
        }
    }
}

const mentions = (expr: unknown, key: string): boolean => (nodeRequire('./dataModel/fieldConversion.mts') as { exprMentions: (e: unknown, k: string) => boolean }).exprMentions(expr, key);

/**
 * What the model validators refuse about sensitive fields: a type whose column is not text, a unique field (a sealed
 * value is never the same twice), a field id too long for its index column, and a computed field that reads one.
 */
export function sensitiveFieldErrors(fields: readonly SensitiveField[], where: string): string[] {
    const errors: string[] = [];
    const sensitiveKeys = fields.filter(isSensitive).map((f) => String(f.key));
    fields.forEach((field, i) => {
        const fw = `${where}.fields[${i}]`;
        if (field.sensitive !== undefined && typeof field.sensitive !== 'boolean') errors.push(`${fw}.sensitive must be true or false`);
        if (!isSensitive(field)) {
            if (field.type === 'computed' && sensitiveKeys.some((k) => mentions(field.computed?.expr, k))) {
                errors.push(`${fw} (computed) reads a sensitive field; a sensitive value is stored encrypted, so the database cannot compute with it`);
            }
            return;
        }
        if (!SENSITIVE_TYPES.includes(String(field.type))) {
            errors.push(`${fw} "${field.key}": only ${SENSITIVE_TYPES.join(', ')} fields can be sensitive`);
        }
        if (field.unique === true) errors.push(`${fw} "${field.key}" cannot be both unique and sensitive`);
        if (typeof field.id === 'string' && blindIndexColumn(field).length > MAX_IDENTIFIER) {
            errors.push(`${fw}.id is too long for a sensitive field`);
        }
    });
    return errors;
}

/** The DDL of a blind-index column and its index (CREATE TABLE adds the column inline through `siblingColumnDef`). */
export function siblingIndexDdl(tableKey: string, field: SensitiveField): string {
    const col = blindIndexColumn(field);
    return `CREATE INDEX IF NOT EXISTS ${qi(`ix${col}`)} ON ${qi(tableKey)} (${qi(col)})`;
}

export function siblingColumnDef(field: SensitiveField): string {
    return `${qi(blindIndexColumn(field))} TEXT`;
}

export function addSiblingDdl(tableKey: string, field: SensitiveField, dialect: string): string[] {
    const add = dialect === 'pg' ? 'ADD COLUMN IF NOT EXISTS' : 'ADD COLUMN';
    return [`ALTER TABLE ${qi(tableKey)} ${add} ${siblingColumnDef(field)}`, siblingIndexDdl(tableKey, field)];
}

type ModelTable = { id?: unknown; key?: unknown; fields?: unknown };
type Model = { tables?: unknown };

function tablesOf(model: Model | null | undefined): ModelTable[] {
    return Array.isArray(model?.tables) ? (model.tables as ModelTable[]).filter((t) => !!t && typeof t === 'object') : [];
}
function fieldsOf(table: ModelTable | undefined): SensitiveField[] {
    return Array.isArray(table?.fields) ? (table.fields as SensitiveField[]).filter((f) => !!f && typeof f === 'object') : [];
}

/** `carryBlindIndex` over a whole model (matched by table and field id): what a save stores. */
export function carryModelBlindIndexes<M extends Model>(before: Model | null | undefined, next: M): M {
    const oldTables = new Map(tablesOf(before).map((t) => [t.id, t]));
    if (!Array.isArray(next?.tables)) return next;
    const tables = (next.tables as ModelTable[]).map((t) => {
        if (!t || typeof t !== 'object' || !Array.isArray(t.fields)) return t;
        const oldFields = new Map(fieldsOf(oldTables.get(t.id)).map((f) => [f.id, f]));
        return { ...t, fields: (t.fields as SensitiveField[]).map((f) => (f && typeof f === 'object' ? carryBlindIndex(f, oldFields.get(f.id)) : f)) };
    });
    return { ...next, tables };
}

/** A field whose sensitivity a save switched: the rows of its table have to be converted. */
export interface SensitiveSwitch { tableId: string; tableKey: string; fieldId: string; fieldKey: string; on: boolean }

/** The fields a save switched on or off (a field new in this save has no rows to convert). */
export function sensitiveSwitches(before: Model | null | undefined, next: Model | null | undefined): SensitiveSwitch[] {
    const oldTables = new Map(tablesOf(before).map((t) => [t.id, t]));
    const out: SensitiveSwitch[] = [];
    for (const t of tablesOf(next)) {
        // A linked table's rows live in its datatable, which converts them itself.
        if ((t as { source?: unknown }).source) continue;
        const oldFields = new Map(fieldsOf(oldTables.get(t.id)).map((f) => [f.id, f]));
        for (const f of fieldsOf(t)) {
            const was = oldFields.get(f.id);
            if (!was || isSensitive(was) === isSensitive(f) || typeof f.id !== 'string') continue;
            out.push({ tableId: String(t.id), tableKey: String(t.key), fieldId: f.id, fieldKey: String(f.key), on: isSensitive(f) });
        }
    }
    return out;
}

/** Carry `blindIndex` from the stored field to the saved one: the column outlives switching sensitivity off. */
export function carryBlindIndex<T extends SensitiveField>(next: T, before: SensitiveField | null | undefined): T {
    if (next.sensitive === true) return { ...next, blindIndex: true };
    if (before && (before.sensitive === true || before.blindIndex === true) && before.id === next.id) return { ...next, blindIndex: true };
    return next;
}
