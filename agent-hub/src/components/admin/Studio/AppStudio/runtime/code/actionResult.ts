import type { AppDefinition } from '../../inspector/appDefinition';

type Dict = Record<string, unknown>;
const isRecord = (value: unknown): value is Dict => !!value && typeof value === 'object' && !Array.isArray(value);

/** Only the declared contracts are needed here. Keep step definitions outside the frame. */
export function actionResults(actions: AppDefinition['actions']): ReadonlyMap<string, unknown> {
    const shapes = new Map<string, unknown>();
    for (const [id, action] of Object.entries(actions ?? {})) {
        if (action?.kind === 'sequence' && isRecord(action.resultShape)) shapes.set(id, action.resultShape);
    }
    return shapes;
}

function projectValue(type: unknown, value: unknown): unknown {
    if (value == null || type === 'json') return value ?? null;
    switch (type) {
        case 'string':
        case 'date': return typeof value === 'string' ? value : null;
        case 'number': return Number.isFinite(value) ? value : null;
        case 'boolean': return typeof value === 'boolean' ? value : null;
        case 'string[]': return Array.isArray(value) && value.every((v) => typeof v === 'string') ? value : null;
        default: return null;
    }
}

/**
 * The event opts in to receiving a result and the action declares which fields it returns.
 * Never forward extra keys from a record, a connector or a structured AI reply to app code.
 * A successful write remains successful if an optional field is absent or has the wrong type.
 */
export function actionResult(shape: unknown, value: unknown): unknown {
    if (!isRecord(shape)) return null;
    if (!isRecord(shape.fields)) return projectValue(shape.type, value);
    if (!isRecord(value)) return null;
    return Object.fromEntries(Object.entries(shape.fields).map(([field, type]) =>
        [field, Object.hasOwn(value, field) ? projectValue(type, value[field]) : null]));
}
