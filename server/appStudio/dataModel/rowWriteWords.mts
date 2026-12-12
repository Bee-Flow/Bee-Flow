/**
 * What a person reads when a row they typed is refused (the rows view of the table designer, a
 * grid or form edit through the record API: routes/studio/appDataRecords.js). Every sentence names
 * the field by the name the person gave it, says what the field takes, and carries a key with
 * values (`details.msg`), so the screen says it in the person's language.
 *
 *   - typedValueRefusal: a number for a whole-number field with decimals, or a value for a number
 *     field that is no number, refused before the write. The database would refuse it too, but its
 *     error names neither the column nor the reason ("A value does not fit its column type").
 *   - wordedWriteError: the engine's refusals of a write (a required value missing, a related row
 *     that does not exist, a value that must be unique, a value that does not fit) with the field
 *     by its name instead of its key.
 *
 * Pure: no database. The values a row holds are never part of a sentence.
 */

import { createRequire } from 'node:module';
import { say } from '../goLive/say.mts';
import type { Said } from '../goLive/say.mts';

const nodeRequire = createRequire(import.meta.url);
const { HttpError } = nodeRequire('../../core/http/errors') as { HttpError: new (status: number, code: string, message: string, details?: unknown) => Error };

type Field = { key?: unknown; name?: unknown; type?: unknown; subtype?: unknown };
type Table = { fields?: unknown };
type Obj = Record<string, unknown>;

const isObj = (v: unknown): v is Obj => v !== null && typeof v === 'object' && !Array.isArray(v);

function fieldsOf(table: unknown): Field[] {
    const list = isObj(table) ? (table as Table).fields : null;
    return Array.isArray(list) ? list.filter(isObj) as Field[] : [];
}

/** The name a person gave the field, else its key. */
const nameOf = (f: Field): string => (typeof f.name === 'string' && f.name.trim() ? f.name : String(f.key ?? ''));

function refusal(status: number, code: string, said: Said, field?: Field): Error {
    const key = field ? String(field.key ?? '') : '';
    return new HttpError(status, code, said.text, { msg: said.msg, ...(key ? { field: key, fieldErrors: { [key]: said.text } } : {}) });
}

/** What a written value is to a number field: a number, or a text that reads as one (a form sends text). */
function numberOf(value: unknown): number | null {
    if (typeof value === 'number') return value;
    if (typeof value === 'string' && value.trim() !== '') return Number(value.trim());
    return null;
}

/**
 * The first written value a number field cannot hold, refused with a sentence that names the
 * field; null when every value fits. An empty value passes: "must have a value" is `required`.
 */
export function typedValueRefusal(table: unknown, values: unknown): Error | null {
    if (!isObj(values)) return null;
    for (const f of fieldsOf(table)) {
        if (f.type !== 'number' || typeof f.key !== 'string' || !Object.hasOwn(values, f.key)) continue;
        const raw = values[f.key];
        if (raw === null || raw === undefined || raw === '') continue;
        const n = numberOf(raw);
        if (n === null || !Number.isFinite(n)) return refusal(422, 'invalid_value', say('studio_apps_tables.write.not_number', { field: nameOf(f) }), f);
        if (f.subtype === 'integer' && !Number.isInteger(n)) return refusal(422, 'invalid_value', say('studio_apps_tables.write.whole_only', { field: nameOf(f) }), f);
    }
    return null;
}

const BOOLISH = new Set([true, false, 0, 1, '0', '1', 'true', 'false']);

/** Whether a written value can be what a field of this type holds (false only when it clearly cannot). */
function fitsType(field: Field, value: unknown): boolean {
    if (value === null || value === undefined || value === '') return true;
    if (field.type === 'number') return Number.isFinite(numberOf(value) ?? NaN);
    if (field.type === 'date' || field.type === 'datetime') return typeof value === 'string' && Number.isFinite(Date.parse(value));
    if (field.type === 'bool') return BOOLISH.has(value as never);
    return true;
}

/**
 * The field the database refused: the one it named (its key, the physical column); for a related
 * row that does not exist, the one relation field the write holds; for a value that does not fit,
 * the one written value that cannot be what its field holds. Null when that is not one field.
 */
function fieldOfError(table: unknown, err: Obj, values: unknown): Field | null {
    const fields = fieldsOf(table);
    const column = typeof err.column === 'string' ? err.column : '';
    if (column) return fields.find((f) => f.key === column) ?? { key: column };
    if (!isObj(values)) return null;
    const written = fields.filter((f) => typeof f.key === 'string' && Object.hasOwn(values, f.key) && values[f.key] !== null && values[f.key] !== undefined);
    let suspects: Field[] = [];
    if (err.code === 'relation_violation') suspects = written.filter((f) => f.type === 'relation');
    if (err.code === 'invalid_value') suspects = written.filter((f) => !fitsType(f, values[f.key as string]));
    return suspects.length === 1 ? suspects[0] : null;
}

const SENTENCES: Record<string, { named: string; plain: string }> = {
    required_value: { named: 'studio_apps_tables.write.required', plain: 'studio_apps_tables.write.required_plain' },
    relation_violation: { named: 'studio_apps_tables.write.no_related', plain: 'studio_apps_tables.write.no_related_plain' },
    unique_violation: { named: 'studio_apps_tables.write.unique', plain: 'studio_apps_tables.write.unique_plain' },
    invalid_value: { named: 'studio_apps_tables.write.invalid', plain: 'studio_apps_tables.write.invalid_plain' },
};

/**
 * The engine's refusal of a write, said with the field's name and a key with values; any other
 * error as it came (the route's own handling answers it).
 */
export function wordedWriteError(err: unknown, table: unknown, values: unknown): unknown {
    if (!isObj(err) || typeof err.code !== 'string' || typeof err.status !== 'number' || !Object.hasOwn(SENTENCES, err.code)) return err;
    // Already said (typedValueRefusal): as it is.
    if (isObj(err.details) && isObj(err.details.msg)) return err;
    const keys = SENTENCES[err.code];
    const field = fieldOfError(table, err, values);
    const said = field ? say(keys.named, { field: nameOf(field) }) : say(keys.plain);
    return refusal(err.status, err.code, said, field ?? undefined);
}
