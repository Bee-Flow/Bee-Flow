/**
 * The pure half of the fill-in form: where the filling stands before the first
 * save, what a field sends and what a calculated field comes to are the web's own
 * (mirror/templateFillModel.ts); the phone adds which step the form is at.
 *
 * The form sends what the person typed ("12,5" for a number): the server
 * coerces and checks it as it does for the assistant and names what does not
 * fit, so the phone keeps no second set of rules.
 */

import { PARAM_TYPES, type ContractParameter, type ParamType } from './types';
import type { FillDocument, FillField, FillTeam } from '../api/fillReaders';

export { calculatedValue, isEmptyValue, localProgress, wireValue } from '../mirror/templateFillModel';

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
