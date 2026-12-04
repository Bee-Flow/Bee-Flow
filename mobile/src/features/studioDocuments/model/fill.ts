/**
 * The pure half of the fill-in form (the web's chat/MessageItem/templateFillModel.ts):
 * where the filling stands before the first save, what a field sends, what a
 * calculated field comes to, and which step the form is at.
 *
 * The form sends what the person typed ("12,5" for a number): the server
 * coerces and checks it as it does for the assistant and names what does not
 * fit, so the phone keeps no second set of rules.
 */

import { PARAM_TYPES, type ContractParameter, type ParamType } from './types';
import type { FillDocument, FillField, FillTeam } from '../api/fillReaders';

/** A field as the editor's value input takes it; a type the phone has no input for is typed as text. */
export function asParameter(f: FillField): ContractParameter {
    const type = (PARAM_TYPES as readonly string[]).includes(f.type) ? (f.type as ParamType) : 'text';
    return {
        key: f.key,
        type,
        label: f.label,
        required: f.required,
        summary: f.help ?? '',
        instructions: f.details ?? '',
        ...(f.options ? { options: f.options } : {}),
        ...(f.fields ? { fields: f.fields.map(asParameter) } : {}),
    };
}

const isBlank = (v: unknown): boolean => v === undefined || v === null || v === '' || (Array.isArray(v) && v.length === 0);

const isEmptyRow = (row: unknown): boolean =>
    row && typeof row === 'object' && !Array.isArray(row)
        ? Object.values(row).every((v) => isBlank(v) || (typeof v === 'string' && v.trim() === ''))
        : isBlank(row) || (typeof row === 'string' && row.trim() === '');

/** What a field sends: an empty text, an unset value or a list without filled rows clears it (null). */
export function wireValue(value: unknown): unknown {
    if (value === undefined || (typeof value === 'string' && value.trim() === '')) return null;
    if (Array.isArray(value)) {
        const rows = value.filter((row) => !isEmptyRow(row));
        return rows.length ? rows : null;
    }
    return value;
}

/** Empty exactly when it would send nothing, as the server counts it. */
export const isEmptyValue = (v: unknown): boolean => wireValue(v) === null;

/** Where the filling stands from the values alone; a calculated field is nobody's to fill in. */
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

/** "12,5" or 12.5 as the server reads a number typed in a field; anything else is no number. */
function amountOf(raw: unknown): number | null {
    if (typeof raw === 'number') return Number.isFinite(raw) ? raw : null;
    if (typeof raw !== 'string') return null;
    const value = raw.trim();
    if (!/^-?\d+(?:[.,]\d+)?$/.test(value) || /^-?\d{1,3}[.,]\d{3}$/.test(value)) return null;
    return Number(value.replace(',', '.'));
}

/** What a calculated field comes to with these values, or null for nothing yet. */
export function calculatedValue(field: Pick<FillField, 'calculate'>, values: Record<string, unknown>): number | null {
    const calc = field.calculate;
    const rows = calc ? values[calc.list] : null;
    if (!calc || !Array.isArray(rows)) return null;
    const amounts = rows
        .map((row) => (row && typeof row === 'object' ? amountOf((row as Record<string, unknown>)[calc.field]) : null))
        .filter((n): n is number => n !== null);
    return amounts.length ? Number(amounts.reduce((a, b) => a + b, 0).toPrecision(12)) : null;
}

/** Empty fields the template has a default for: what "Accept all suggestions" fills in. */
export function openSuggestions(doc: Pick<FillDocument, 'fields'>, values: Record<string, unknown>): FillField[] {
    return doc.fields.filter((f) => f.suggestion !== undefined && (values[f.key] === undefined || values[f.key] === null || values[f.key] === ''));
}

/** Filling in, ready for the final check, checked (ready to finish), finished. */
export type FillPhase = 'fill' | 'check' | 'finish' | 'done';

export function phaseOf(state: { finished: boolean; complete: boolean }, team: FillTeam, checkFailed: boolean): FillPhase {
    if (state.finished) return 'done';
    if (!state.complete) return 'fill';
    return team.review || checkFailed ? 'finish' : 'check';
}

/** A value in words: a list as its rows, yes or no, anything else as written. */
export function describeValue(value: unknown, yes: string, no: string): string {
    if (typeof value === 'boolean') return value ? yes : no;
    if (Array.isArray(value)) {
        return value.map((r) => (r && typeof r === 'object' ? Object.values(r as Record<string, unknown>).map(String).join(' – ') : String(r))).join('; ');
    }
    return String(value ?? '');
}
