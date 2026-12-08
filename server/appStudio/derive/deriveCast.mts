/**
 * A derived value as the target field stores it, read the way the mailbox import reads a cell
 * (the spreadsheet cell codec plus the field's format check), so "12,5" in a number field and a
 * choice that is not one of the field's options are caught the same way in both. The field's own
 * validation rules (min/max, length, pattern) are checked here too, as a write checks them
 * (core/dataEngine/fieldRules.mts): a value that breaks one does not fit, so the target stays
 * empty instead of a backfill storing it or an import failing on it.
 */

import { createRequire } from 'node:module';
import type { DeriveField } from './deriveShape.mts';

const nodeRequire = createRequire(import.meta.url);
const { readCell } = nodeRequire('../../core/dataEngine/sources/spreadsheetFile/cells') as {
    readCell: (raw: unknown, entry: { type?: string }) => string | number | boolean | null;
};
type FieldRules = { fieldValueProblem: (field: never, value: unknown) => string | null };
let fieldRules: FieldRules | null = null;
const valueProblem = (field: DeriveField, value: unknown): string | null => {
    fieldRules ??= nodeRequire('../../core/dataEngine/fieldRules.mts') as FieldRules;
    return fieldRules.fieldValueProblem(field as never, value);
};

/** True when the field declares validation rules. */
const hasValidation = (field: DeriveField): boolean => {
    const v = (field as { validation?: unknown }).validation;
    return v !== null && typeof v === 'object' && !Array.isArray(v);
};

/** What castValue answers for a value that does not fit the field. */
export const NO_FIT: unique symbol = Symbol('derive.noFit');
export type Cast = string | number | boolean | string[] | null | typeof NO_FIT;

const TRUE_VALUES: readonly unknown[] = [true, 1, '1', 't', 'true'];

function optionSet(field: DeriveField): Set<string> | null {
    const list = Array.isArray(field.options) ? field.options : [];
    if (!list.length) return null;
    return new Set(list.map((o) => String(o !== null && typeof o === 'object' ? ((o as { value?: unknown; label?: unknown }).value ?? (o as { label?: unknown }).label ?? '') : o)));
}

/** The values of a list, one text each: trimmed, empty ones and repeats left out. */
function listOf(value: unknown): string[] | null {
    const items = Array.isArray(value) ? value : [value];
    const out: string[] = [];
    for (const item of items) {
        if (item === null || item === undefined) continue;
        if (typeof item === 'object') return null;
        const text = String(item).trim();
        if (text && !out.includes(text)) out.push(text);
    }
    return out;
}

/** A list of choices: every value a rule found, each one of the field's options when it has some. */
function multiCaster(field: DeriveField): (value: unknown) => Cast {
    const options = optionSet(field);
    return (value) => {
        if (value === null || value === undefined || value === '') return null;
        const list = listOf(value);
        if (list === null) return NO_FIT;
        if (!list.length) return null;
        if (options && list.some((v) => !options.has(v))) return NO_FIT;
        return list;
    };
}

/** A caster for one field: the option set and the type are read once, not per row. */
export function casterFor(field: DeriveField): (value: unknown) => Cast {
    const type = field.type;
    if (type === 'relation') return (v) => (v === null || v === undefined || v === '' ? null : String(v));
    if (type === 'multiselect') return multiCaster(field);
    const cellType = type === 'number' || type === 'date' || type === 'datetime' || type === 'bool' ? type : 'text';
    const options = type === 'select' ? optionSet(field) : null;
    const whole = type === 'number' && field.subtype === 'integer';
    // The value shape (a text format) and the validation rules, as a write checks them.
    const ruled = (typeof field.format === 'string' && field.format !== '') || hasValidation(field);
    return (value) => {
        if (value === null || value === undefined || value === '') return null;
        if (typeof value === 'object' && !(value instanceof Date)) return NO_FIT;
        const out = readCell(value, { type: cellType });
        if (out === null) return NO_FIT;
        if (whole && !Number.isInteger(out)) return NO_FIT;
        if (options && !options.has(String(out))) return NO_FIT;
        if (ruled && valueProblem(field, out) !== null) return NO_FIT;
        return typeof out === 'string' && out.trim() === '' ? null : out;
    };
}

function typeReason(field: DeriveField): string {
    if (field.type === 'number') return field.subtype === 'integer' ? 'the result is not a whole number' : 'the result is not a number';
    if (field.type === 'date' || field.type === 'datetime') return 'the result is not a date';
    if (field.type === 'bool') return 'the result is not yes or no';
    if (field.type === 'select') return 'the result is not one of the field\'s choices';
    if (field.type === 'multiselect') return 'a result is not one of the field\'s choices';
    return 'the result does not fit the field';
}

/** Why a value did not fit, in words (never the value itself). */
export function noFitReason(field: DeriveField): string {
    const reason = typeReason(field);
    return hasValidation(field) ? `${reason} or breaks the field's rules` : reason;
}

/** A stored list of choices (JSON text in both engines) as a list; null when it holds none. */
function storedList(v: unknown): string[] | null {
    let list: unknown = v;
    if (typeof v === 'string') {
        try { list = JSON.parse(v); } catch { list = [v]; }
    }
    const out = listOf(list);
    return out && out.length ? out : null;
}

/**
 * A value as it was stored, in the form a rule reads and the import hands over: a yes/no as
 * true/false, a number as a number, a date as its ISO text.
 */
export function storedValue(v: unknown, type: string | undefined): unknown {
    if (v === null || v === undefined) return null;
    if (type === 'bool') return TRUE_VALUES.includes(v);
    if (type === 'number') { const n = Number(v); return Number.isFinite(n) ? n : null; }
    if (type === 'multiselect') return storedList(v);
    if (type === 'date') return (v instanceof Date ? v.toISOString() : String(v)).slice(0, 10);
    if (type === 'datetime') {
        const text = v instanceof Date ? v.toISOString() : String(v);
        const t = Date.parse(text);
        return Number.isNaN(t) ? text : new Date(t).toISOString();
    }
    return v;
}
