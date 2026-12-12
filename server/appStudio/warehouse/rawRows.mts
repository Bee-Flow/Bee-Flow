/**
 * The values of a raw row as the load path stores them: the canonical source key (`_bf_key`),
 * the hash of the mapped values (`_bf_hash`), the row id derived from the key (so a relation to
 * a raw row survives a reload), the hash an erased key is suppressed by, and each value turned
 * into what its column takes. A value that cannot be turned into its field's type is a REJECT:
 * the row is not written, and the reject keeps the key, the field and that one cell's text,
 * never another value of the row.
 */

import { createHash, createHmac, hkdfSync } from 'node:crypto';
import { formatOf, parseDate, parseDateTime, parseNumber, type ValueFormat } from './valueFormats.mts';

type Obj = Record<string, unknown>;
/** A field of a raw table as a load writes it; `format`: how the source writes its dates and numbers (load.formats). */
export type RawField = { key: string; type: string; format?: ValueFormat };
/**
 * A value of a source row that could not be stored. `subjects`: the texts of the row's subject
 * fields, so a load leaves out the rejects of an erased person; never written anywhere.
 */
export type Reject = { rowKey: string; field: string; cellText: string; reason: string; subjects?: string[] };

/**
 * Why a value cannot be stored: by code (the wizard and the panel translate it, studio_warehouse.reject.<code>)
 * and in English (the reject log and the builder's tools keep the English).
 */
export const REJECT_REASONS = Object.freeze({
    not_number: 'not a number', not_bool: 'not true or false', not_date: 'not a date', not_datetime: 'not a date and time', key_empty: 'the key is empty',
});
export type RejectCode = keyof typeof REJECT_REASONS;

/** The code of an English reject reason; null for a reason no code names. */
export function rejectCodeOf(reason: string): RejectCode | null {
    return (Object.keys(REJECT_REASONS) as RejectCode[]).find((c) => REJECT_REASONS[c] === reason) ?? null;
}

const CELL_TEXT_MAX = 200;
const sha = (s: string): string => createHash('sha256').update(s).digest('hex');

/** One key part as text: dates as ISO, numbers as written, empty as ''. */
function partText(v: unknown): string {
    if (v === null || v === undefined) return '';
    if (v instanceof Date) return v.toISOString();
    if (typeof v === 'object') return JSON.stringify(v);
    return String(v);
}

/** The canonical key of a row: the one value, or the JSON list of the parts for a composite key. */
export function canonicalKey(parts: readonly unknown[]): string {
    if (parts.length === 1) return partText(parts[0]);
    return JSON.stringify(parts.map(partText));
}

/** The key of a source row by the load block's key fields; null when a part is empty. */
export function keyOfRow(row: Obj, keyFields: readonly string[]): string | null {
    const parts = keyFields.map((k) => row[k]);
    if (parts.some((p) => p === null || p === undefined || p === '')) return null;
    return canonicalKey(parts);
}

/** The row id a raw row gets: the same for the same key in the same table, on every load. */
export function rowIdOf(tableId: string, key: string): string {
    return `rw_${sha(`${tableId}\u0000${key}`).slice(0, 29)}`;
}

/** What `_bf_suppressed` keeps of an erased key: a hash, never the key. */
export function suppressHash(tableId: string, key: string): string {
    return sha(`suppress\u0000${tableId}\u0000${key}`);
}

/**
 * A person's value as a suppression keeps it, by the rule of erase.mts subjectMatch: trimmed of
 * spaces at both ends (as `btrim` does), an e-mail address (it holds "@") in lower case.
 */
export function subjectNormal(value: string): string {
    let start = 0;
    let end = value.length;
    while (start < end && value[start] === ' ') start += 1;
    while (end > start && value[end - 1] === ' ') end -= 1;
    const text = value.slice(start, end);
    return text.includes('@') ? text.toLowerCase() : text;
}

const purposeKeys = new Map<string, Buffer>();

/**
 * A key derived from the server's MASTER_ENCRYPTION_KEY for one purpose alone (HKDF with the purpose
 * as its info, as core/privacy/customData/mask.js derives its key); `need` says what is refused without it.
 */
function purposeKey(info: string, need: string): Buffer {
    const known = purposeKeys.get(info);
    if (known) return known;
    const master = process.env.MASTER_ENCRYPTION_KEY;
    if (!master) throw new Error(`MASTER_ENCRYPTION_KEY is required ${need}.`);
    const key = Buffer.from(hkdfSync('sha256', master, '', info, 32));
    purposeKeys.set(info, key);
    return key;
}

/**
 * The key of the subject hashes: derived for this purpose alone, so a guessed e-mail address or
 * phone number cannot be tested against `_bf_suppressed` or `_bf_rejects` without the server's key.
 */
function subjectHashKey(): Buffer {
    return purposeKey('warehouse:subject-suppression:v1', 'to keep an erased person out of later loads');
}

/**
 * The secret of the row ids of a grouped model table (recipeSteps/group.mts), as hex: an HMAC with a
 * key derived for this purpose alone, the table id as its context. So the id of a group is the same
 * at every refresh of the table, differs between tables, and cannot be tested against a guessed
 * value of the group (a person's e-mail address) without the server's key.
 */
export function groupRowIdKey(tableId: string): string {
    return createHmac('sha256', purposeKey('warehouse:group-row-id:v1', 'to give the rows of a grouped model table their ids')).update(`group-row-id\u0000${tableId}`).digest('hex');
}

/** The rowIdKey of compileRecipe for a model table (or a preview of one): its own secret, made only when a group needs it. */
export const rowIdKeyOf = (table: unknown): (() => string) => () => groupRowIdKey(String((table as { id?: unknown } | null)?.id ?? ''));

/** What `_bf_suppressed` (and a reject) keeps of a person's value: a hash keyed with the server's key, never the value. */
export function subjectSuppressHash(tableId: string, value: string): string {
    return createHmac('sha256', subjectHashKey()).update(`subject\u0000${tableId}\u0000${subjectNormal(value)}`).digest('hex');
}

/** The hash of a row's stored values, in field order. */
export function valuesHash(fields: readonly RawField[], values: Obj): string {
    return sha(JSON.stringify(fields.map((f) => (values[f.key] === undefined ? null : values[f.key]))));
}

const cellText = (v: unknown): string => partText(v).slice(0, CELL_TEXT_MAX);
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const ISO_DATETIME_START = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/;

type Coerced = { value: unknown } | { bad: string };
const TRUE_WORDS = new Set(['true', '1', 'yes', 'ja', 'y']);
const FALSE_WORDS = new Set(['false', '0', 'no', 'nee', 'n']);

/** Per column type: a non-empty value turned into what the column takes. */
const COERCE: Record<string, (v: unknown) => Coerced> = {
    number: (v) => {
        const n = typeof v === 'number' ? v : Number(String(v).trim());
        return Number.isFinite(n) ? { value: n } : { bad: REJECT_REASONS.not_number };
    },
    bool: (v) => {
        if (typeof v === 'boolean') return { value: v };
        const s = String(v).trim().toLowerCase();
        if (TRUE_WORDS.has(s)) return { value: true };
        return FALSE_WORDS.has(s) ? { value: false } : { bad: REJECT_REASONS.not_bool };
    },
    date: (v) => {
        const s = v instanceof Date ? v.toISOString().slice(0, 10) : String(v).trim().slice(0, 10);
        return DATE_RE.test(s) && !Number.isNaN(Date.parse(s)) ? { value: s } : { bad: REJECT_REASONS.not_date };
    },
    datetime: (v) => {
        const t = v instanceof Date ? v.getTime() : Date.parse(String(v));
        return Number.isFinite(t) ? { value: new Date(t).toISOString() } : { bad: REJECT_REASONS.not_datetime };
    },
    multiselect: (v) => ({ value: JSON.stringify(Array.isArray(v) ? v.map(partText) : [partText(v)]) }),
    json: (v) => (typeof v === 'string' ? { value: v } : { value: JSON.stringify(v) }),
};

/**
 * A text value read under the column's format (valueFormats.mts): "6588,83" with a decimal comma,
 * "10-01-2026" day first. Null when the format does not apply, so the plain reading decides. A
 * date written year first ("2026-01-10") is read as such under any order: it cannot be mistaken.
 */
function formatted(type: string, v: unknown, format: ValueFormat | undefined): Coerced | null {
    if (!format || typeof v !== 'string') return null;
    if (type === 'number' && format.decimal) {
        const n = parseNumber(v, format.decimal);
        return n === null ? { bad: REJECT_REASONS.not_number } : { value: n };
    }
    if ((type === 'date' || type === 'datetime') && format.date) {
        const parse = type === 'date' ? parseDate : parseDateTime;
        const out = parse(v, format.date) ?? parse(v, 'ymd');
        if (out !== null) return { value: out };
        // An ISO date and time with a zone ("2026-01-10T10:00:00Z") cannot be mistaken either: the plain reading takes it.
        if (ISO_DATETIME_START.test(v.trim())) return null;
        return type === 'date' ? { bad: REJECT_REASONS.not_date } : { bad: REJECT_REASONS.not_datetime };
    }
    return null;
}

/** One value turned into what its column takes; `{ bad }` says why it cannot be. */
export function coerceValue(type: string, v: unknown, format?: ValueFormat): Coerced {
    if (v === null || v === undefined || v === '') return { value: null };
    const read = formatted(type, v, format);
    if (read) return read;
    const coerce = Object.hasOwn(COERCE, type) ? COERCE[type] : null;
    return coerce ? coerce(v) : { value: typeof v === 'object' ? JSON.stringify(v) : String(v) };
}

/**
 * The stored values of one source row, or its rejects. Only the fields of the raw table are
 * kept: a source field the model does not name is not stored (data minimisation).
 */
export function mapRow(fields: readonly RawField[], row: Obj, rowKey: string): { values: Obj } | { rejects: Reject[] } {
    const values: Obj = {};
    const rejects: Reject[] = [];
    for (const f of fields) {
        const out = coerceValue(f.type, row[f.key], f.format);
        if ('bad' in out) rejects.push({ rowKey, field: f.key, cellText: cellText(row[f.key]), reason: out.bad });
        else values[f.key] = out.value;
    }
    return rejects.length ? { rejects } : { values };
}

/** The fields of a raw table as a load writes them, each with the format the load block names for it. */
export function rawFieldsOf(table: Obj | null, load: unknown): RawField[] {
    const fields = table && Array.isArray(table.fields) ? table.fields.filter((f): f is Obj => f !== null && typeof f === 'object' && !Array.isArray(f)) : [];
    return fields.map((f) => {
        const key = String(f.key);
        const format = formatOf(load, key);
        return { key, type: String(f.type), ...(format ? { format } : {}) };
    });
}
