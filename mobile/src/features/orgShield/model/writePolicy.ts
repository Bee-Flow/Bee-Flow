import { buildPayload, deepEqual, FIELD_STAGE, normaliseDoc } from './fields';
import type { ShieldFields, ToolClass } from './types';

const record = (value: unknown): Record<string, unknown> =>
    typeof value === 'object' && value !== null && !Array.isArray(value) ? value as Record<string, unknown> : {};

/**
 * The app controls built-in categories. Keep any application exemptions and
 * custom categories attached to a changed tool class. Omit untouched classes.
 */
function changedTools(doc: Record<string, unknown>, before: ShieldFields, after: ShieldFields) {
    const saved = record(doc.toolPiiPolicy);
    const changed: Partial<Record<ToolClass, unknown>> = {};
    for (const kind of ['internal', 'external'] as const) {
        const original = before.toolPiiPolicy[kind].blockCategories;
        const selected = after.toolPiiPolicy[kind].blockCategories;
        if (deepEqual(selected, original)) continue;
        const policy = record(saved[kind]);
        const kept = Array.isArray(policy.blockCategories)
            ? policy.blockCategories.filter((id) => typeof id === 'string' && !original.includes(id))
            : [];
        changed[kind] = { ...policy, blockCategories: [...selected, ...kept] };
    }
    return changed;
}

export function policyWrite(doc: Record<string, unknown>, fields: ShieldFields): Record<string, unknown> {
    const next = buildPayload(doc, fields);
    if (!Object.hasOwn(doc, 'revision')) return next;
    const original = normaliseDoc(doc);
    const previous = buildPayload(doc, original);
    const patch: Record<string, unknown> = { enabled: fields.enabled, revision: doc.revision };
    for (const key of Object.keys(FIELD_STAGE)) {
        if (!deepEqual(previous[key], next[key])) {
            patch[key] = key === 'toolPiiPolicy' ? changedTools(doc, original, fields) : next[key];
        }
    }
    if ('piiDetectionCategories' in patch && Array.isArray(doc.piiDetectionCategories)) {
        const kept = doc.piiDetectionCategories.filter((id) => typeof id === 'string' && !original.piiCategories.includes(id));
        patch.piiDetectionCategories = [...fields.piiCategories, ...kept];
    }
    return patch;
}
