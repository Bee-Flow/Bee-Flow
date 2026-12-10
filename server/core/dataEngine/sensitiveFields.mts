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
import { SENSITIVE_TYPES, INDEX_SLOTS, isSensitive, hasBlindIndex, blindIndexColumn, SensitiveParam, exprMentions, type SensitiveField } from '../../stores/lib/sensitiveFieldModel.mts';
export * from '../../stores/lib/sensitiveFieldModel.mts';

const nodeRequire = createRequire(import.meta.url);
// Loaded on use: the compiler and the DDL both require this module, so a top-level require would close a cycle.
type CompileErrorClass = new (message: string) => Error;
const CompileError = function (this: unknown, message: string): Error {
    const Real = (nodeRequire('./queryCompilerCore') as { CompileError: CompileErrorClass }).CompileError;
    return new Real(message);
} as unknown as CompileErrorClass;
/** Identifier quoting, the same as queryCompilerCore.qi. */
const qi = (name: string): string => '"' + String(name).replace(/"/g, '""') + '"';

const MAX_IDENTIFIER = 63;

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
    const refused = clause.otherField !== undefined && clause.otherField !== null ? 'compare it with another column'
        : !EXACT_OPS.has(op) ? `filter it with ${op}` : null;
    if (refused) {
        if (isSensitive(field)) throw refusalFor(field, refused);
        return false;
    }
    out.sql.push(exactSql(field, op, clause.value, out, dialect));
    return true;
}

/** The SQL of an exact operator on a field with a blind index. */
function exactSql(field: SensitiveField, op: string, value: unknown, out: Out, dialect: string): string {
    const col = qi(String(field.key));
    switch (op) {
        case 'isNull': return `${col} IS NULL`;
        case 'isNotNull': return `${col} IS NOT NULL`;
        case 'eq': return matchSql(field, [value], out);
        case 'neq': return `(${col} IS NOT NULL AND NOT ${matchSql(field, [value], out)})`;
        default: {
            if (!Array.isArray(value)) throw new CompileError(`${op} needs a list of values, not ${typeof value}`);
            if (value.length === 0) return op === 'in' ? (dialect === 'pg' ? 'FALSE' : '0') : (dialect === 'pg' ? 'TRUE' : '1');
            const match = matchSql(field, value, out);
            return op === 'in' ? match : `(${col} IS NULL OR NOT ${match})`;
        }
    }
}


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
            if (field.type === 'computed' && sensitiveKeys.some((k) => exprMentions(field.computed?.expr, k))) {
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

/**
 * The blind-index columns of a new table's sensitive fields. The migration plan adds their indexes after the CREATE,
 * because that statement is also replayed on a table that exists (a no-op then).
 */
export function siblingColumnDefs(fields: readonly SensitiveField[] | undefined): string[] {
    return (fields || []).filter(hasBlindIndex).map(siblingColumnDef);
}

/** What a column added now needs next to it: the blind index of a sensitive field, else nothing. */
export function siblingDdlFor(tableKey: string, field: SensitiveField, dialect: string): string[] {
    return hasBlindIndex(field) ? addSiblingDdl(tableKey, field, dialect) : [];
}
