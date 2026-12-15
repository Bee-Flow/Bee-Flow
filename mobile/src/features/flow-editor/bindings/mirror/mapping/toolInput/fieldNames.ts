// GENERATED from agent-hub/src/components/automation/Builder/mapping/toolInput/fieldNames.ts by scripts/gen-shared-mirror.mjs — do not edit
/** Field names are assigned to JavaScript objects in the runner. */
export const reservedFieldNames = new Set(['__proto__', 'constructor', 'prototype']);

export function freeFieldName(base: string, taken: ReadonlySet<string>, own?: string) {
    let name = base;
    let suffix = 1;
    while (reservedFieldNames.has(name) || (name !== own && taken.has(name))) {
        name = `${base}${own === undefined ? '' : '_'}${++suffix}`;
    }
    return name;
}

/** Keep the original position and every sibling, including a field that
 * happens to use the second or third suggested name already. */
export function replaceField(inputs: Record<string, unknown>, key: string, name: string, value: unknown) {
    if (reservedFieldNames.has(name) || (key !== name && Object.hasOwn(inputs, name))) return inputs;
    return Object.fromEntries(Object.entries(inputs).map(([k, v]) => k === key ? [name, value] : [k, v]));
}
