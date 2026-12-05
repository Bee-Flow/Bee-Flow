// GENERATED from agent-hub/src/components/chat/MessageItem/templateFillModel.ts by scripts/gen-shared-mirror.mjs — do not edit
/**
 * The pure half of the template-fill card: where the filling stands before
 * the first save, what a field sends, and the fields as the form renders them.
 *
 * The form sends what the person typed, as text where the field is a number
 * ("12,5"): the server coerces and type-checks it exactly as it does for the
 * assistant (server/core/documents/templateValues.mts) and names what does not
 * fit, so the browser does not keep a second set of rules.
 */
import type { FillField } from '../api/fillReaders';
import type { TemplateFillField, TemplateFillFieldType } from './templateFillTypes';

const FIELD_TYPES = new Set(['text', 'number', 'date', 'boolean', 'choice', 'list', 'image']);

const isBlank = (v: unknown): boolean => v === undefined || v === null || v === ''
    || (Array.isArray(v) && v.length === 0);

/**
 * Where the filling stands from the values alone (the server's answer replaces it after a save). A calculated
 * field is nobody's to fill in: it is not counted, as the server does not count it.
 */
export function localProgress(all: FillField[], values: Record<string, unknown>) {
    const fields = all.filter((f) => !f.calculate);
    const missingRequired = fields.filter((f) => f.required && isEmptyValue(values[f.key])).map((f) => ({ key: f.key, label: f.label }));
    return {
        missingRequired,
        filled: fields.filter((f) => !isEmptyValue(values[f.key])).length,
        total: fields.length,
        complete: missingRequired.length === 0,
    };
}

/** "12,5" or 12.5 as a number, as the server reads a number typed in a field; anything else is no number. */
function amountOf(raw: unknown): number | null {
    if (typeof raw === 'number') return Number.isFinite(raw) ? raw : null;
    if (typeof raw !== 'string') return null;
    const text = raw.trim();
    if (!/^-?\d+(?:[.,]\d+)?$/.test(text) || /^-?\d{1,3}[.,]\d{3}$/.test(text)) return null;
    return Number(text.replace(',', '.'));
}

/** What a calculated field comes to with these values (documentContract.js applyCalculations), or null for nothing yet. */
export function calculatedValue(field: Pick<FillField, 'calculate'>, values: Record<string, unknown>): number | null {
    const calc = field.calculate;
    const rows = calc ? values[calc.list] : null;
    if (!calc || !Array.isArray(rows)) return null;
    const amounts = rows.map((row) => (row && typeof row === 'object' ? amountOf((row as Record<string, unknown>)[calc.field]) : null))
        .filter((n): n is number => n !== null);
    return amounts.length ? Number(amounts.reduce((a, b) => a + b, 0).toPrecision(12)) : null;
}

/** A list row the person left empty (an added row nobody typed in). */
const isEmptyRow = (row: unknown): boolean => (row && typeof row === 'object' && !Array.isArray(row)
    ? Object.values(row).every((v) => isBlank(v) || (typeof v === 'string' && v.trim() === ''))
    : isBlank(row) || (typeof row === 'string' && row.trim() === ''));

/** What a field sends: an empty text, an unset value or a list without filled rows clears it (null). */
export function wireValue(value: unknown): unknown {
    if (value === undefined || (typeof value === 'string' && value.trim() === '')) return null;
    if (Array.isArray(value)) {
        const rows = value.filter((row) => !isEmptyRow(row));
        return rows.length ? rows : null;
    }
    return value;
}

/**
 * Whether a field counts as empty: exactly when it would send nothing. Blank
 * text and a list of only blank rows are empty, as the server counts them, so
 * the groups, the counters and the server's answer always agree.
 */
export const isEmptyValue = (v: unknown): boolean => wireValue(v) === null;

/** A contract field as the form renders it: a known type, an example as text. */
export function formField(f: FillField): TemplateFillField {
    const example = f.example === undefined || f.example === null ? undefined
        : typeof f.example === 'string' ? f.example : JSON.stringify(f.example);
    return {
        key: f.key,
        label: f.label,
        type: (FIELD_TYPES.has(f.type) ? f.type : 'text') as TemplateFillFieldType,
        required: f.required,
        ...(f.options ? { options: f.options } : {}),
        ...(f.help ? { help: f.help } : {}),
        ...(f.details ? { details: f.details } : {}),
        ...(example !== undefined ? { example } : {}),
        ...(f.suggestion !== undefined ? { suggestion: f.suggestion } : {}),
        ...(f.fields ? { fields: f.fields.map(formField) } : {}),
        ...(f.calculate ? { calculate: f.calculate } : {}),
    };
}
