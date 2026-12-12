/**
 * What a condition of a measure ("Only rows where …") offers for its field: the comparisons that
 * fit the field, and how its value is picked. A choice field offers its choices by their labels
 * and stores the key; a yes/no field yes or no; a date a date; a number a number; a relation the
 * rows of its table. A person never has to know how a value is stored. Pure; ConditionValue.tsx
 * draws it.
 */
import { FILTER_OPS, YES_NO_TYPES, storedType } from './measureEdit';
import type { FilterOp } from './measureEdit';

export interface ConditionField {
    key: string;
    name?: string;
    type?: string;
    options?: unknown[];
    relation?: { table?: string; many?: boolean; displayField?: string } | null;
    computed?: { type?: string };
}

/** How the value of a condition is picked. */
export type ValueInput = 'choice' | 'yesno' | 'date' | 'number' | 'relation' | 'text';

const INPUT_BY_TYPE: Readonly<Record<string, ValueInput>> = {
    select: 'choice', multiselect: 'choice', date: 'date', datetime: 'date',
    number: 'number', integer: 'number', autonumber: 'number',
};

export function valueInputOf(field: ConditionField | undefined): ValueInput {
    if (!field) return 'text';
    // The same reading of a field's type as the save's (measureEdit.typedValue): a computed field by its result.
    const type = storedType(field);
    if (type && YES_NO_TYPES.has(type)) return 'yesno';
    if (type === 'relation') return field.relation && !field.relation.many ? 'relation' : 'text';
    return (type && INPUT_BY_TYPE[type]) || 'text';
}

const EQUALITY: readonly FilterOp[] = ['eq', 'neq', 'isNull', 'isNotNull'];

/** The comparisons a condition on `field` offers: an order only for numbers and dates; the one it has always stays. */
export function opsFor(field: ConditionField | undefined, current: FilterOp): FilterOp[] {
    const input = valueInputOf(field);
    const ops = input === 'number' || input === 'date' ? [...FILTER_OPS] : [...EQUALITY];
    return ops.includes(current) ? ops : [...ops, current];
}

/** A choice as the model stores it: a string, or { value, label }. */
export interface Choice { value: string; label: string }

export function choicesOf(field: ConditionField | undefined): Choice[] {
    const raw = Array.isArray(field?.options) ? field.options : [];
    return raw.map((o): Choice => {
        if (o && typeof o === 'object') {
            const obj = o as { value?: unknown; label?: unknown };
            const value = String(obj.value ?? obj.label ?? '');
            return { value, label: String(obj.label ?? value) };
        }
        return { value: String(o ?? ''), label: String(o ?? '') };
    }).filter((c) => c.value !== '');
}

/** The label a person reads for a stored value of `field`. */
export function valueLabel(field: ConditionField | undefined, value: unknown, yes: string, no: string): string {
    const input = valueInputOf(field);
    if (input === 'choice') return choicesOf(field).find((c) => c.value === String(value))?.label ?? String(value ?? '');
    if (input === 'yesno') return value === true || value === 'true' ? yes : no;
    return String(value ?? '');
}

/** The value a condition starts with when its field changes: nothing, so a key from another field is never kept. */
const valueAfterFieldChange = (): string => '';
