/** What the table editors know about sensitive columns (stored encrypted): the types, the status and the operators. */

/** The field types whose values can be stored as sensitive (the server refuses any other). */
export const SENSITIVE_TYPES: readonly string[] = ['text', 'richtext', 'select', 'multiselect', 'json'];

/** Where the server's conversion of one column stands (the `sensitive` list of the schema / tables answer). */
export interface SensitiveStatus {
    fieldId: string;
    fieldKey?: string;
    sensitive?: boolean;
    remaining: number;
    converting?: boolean;
}

/** The status of one field, by id. */
export function statusOfField(list: readonly SensitiveStatus[] | null | undefined, fieldId: string | undefined): SensitiveStatus | null {
    if (!fieldId || !Array.isArray(list)) return null;
    return list.find((s) => s && s.fieldId === fieldId) || null;
}

/** Operators an exact filter on a sensitive column may use (the rest need the plain value). */
export const SENSITIVE_FILTER_OPS: readonly string[] = ['eq', 'neq', 'in', 'notIn', 'isNull', 'isNotNull'];

/** The operators a column may use in a filter: on a sensitive column only the exact ones (the rest need the plain value). */
export function filterOpsFor(column: object | null | undefined, ops: readonly string[]): string[] {
    return (column as { sensitive?: unknown } | null | undefined)?.sensitive === true ? ops.filter((o) => SENSITIVE_FILTER_OPS.includes(o)) : [...ops];
}
