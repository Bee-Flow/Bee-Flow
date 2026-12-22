/**
 * Provider-facing summaries. Studio owns and validates the complete schemas.
 * Only descriptive prose is shortened. Required fields, enums, nested types,
 * limits, defaults and object property names keep their original meaning.
 */
type Fields = Record<string, unknown>;
type Level = 'summary' | 'short' | 'minimal';
const HELP_TOOL = 'app_inspect_catalog';
const GUIDE = 'For the complete instructions and schema of a tool, request components:["tool:app_tool_name"] by its exact name, one at a time.';
const summaries = new WeakMap<object, Map<Level, object>>();

function record(value: unknown): value is Fields {
    return !!value && typeof value === 'object' && !Array.isArray(value);
}

function shorten(value: string, cap: number) {
    if (value.length <= cap) return value;
    const clipped = value.slice(0, cap);
    const stop = Math.max(clipped.lastIndexOf('. '), clipped.lastIndexOf('.\n'));
    if (stop >= cap / 3) return clipped.slice(0, stop + 1);
    const word = clipped.lastIndexOf(' ');
    return clipped.slice(0, word > cap / 2 ? word : cap).trimEnd() + '…';
}

const maps = new Set(['properties', 'patternProperties', '$defs', 'definitions', 'dependentSchemas']);
const children = new Set(['items', 'additionalProperties', 'oneOf', 'allOf', 'anyOf', 'prefixItems', 'contains', 'not', 'if', 'then', 'else']);

function schema(node: unknown, detail: Level, depth = 0): unknown {
    if (Array.isArray(node)) return node.map(item => schema(item, detail, depth + 1));
    if (!record(node)) return node;
    const next: Fields = { ...node };
    for (const [k, v] of Object.entries(node)) {
        if (k === 'description' && typeof v === 'string') {
            if (detail === 'minimal' || (detail === 'short' && depth > 1)) delete next[k];
            else next[k] = shorten(v, detail === 'short' ? 50 : 100);
        } else if (maps.has(k) && record(v)) {
            next[k] = Object.fromEntries(Object.entries(v).map(([field, sub]) => [field, schema(sub, detail, depth + 1)]));
        } else if (children.has(k)) next[k] = schema(v, detail, depth + 1);
    }
    return next;
}

export function nameOfTool(value: unknown): string {
    return record(value) && record(value.function) && typeof value.function.name === 'string' ? value.function.name : '';
}

function project<T>(tool: T, detail: Level): T {
    if (!record(tool) || !record(tool.function) || !nameOfTool(tool)) return tool;
    const hit = summaries.get(tool)?.get(detail);
    if (hit) return hit as T;
    const fn = { ...tool.function };
    const cap = { summary: 230, short: 124, minimal: 72 }[detail];
    if (typeof fn.description === 'string') fn.description = shorten(fn.description, cap);
    if (fn.name === HELP_TOOL) fn.description = 'Inspect component props, step fields and topic:<name> references. ' + GUIDE;
    if (fn.parameters) fn.parameters = schema(fn.parameters, detail);
    const out = { ...tool, function: fn };
    const cache = summaries.get(tool) ?? new Map<Level, object>();
    cache.set(detail, out);
    summaries.set(tool, cache);
    return out;
}

export function modelMenu<T>(tools: readonly T[], detail: Level): T[] {
    // The specialised data view has its own compact toolset and no guide.
    if (!tools.some(t => nameOfTool(t) === HELP_TOOL)) return [...tools];
    return tools.map(t => project(t, detail));
}

/** The live role's own server-authorised menu is the only source of detail.
 * No global lookup, side effect, or second model call. Ordinary topics and
 * component requests continue to the catalogue as before. */
export function readToolGuide(args: Fields, tools: readonly unknown[]) {
    const list = args.components;
    if (!Array.isArray(list) || !list.some(x => typeof x === 'string' && x.startsWith('tool:'))) return null;
    if (list.length !== 1 || Object.keys(args).some(key => key !== 'components')) return { error: GUIDE };
    const name = list[0].slice(5);
    const found = tools.find(t => nameOfTool(t) === name);
    if (!name || !record(found) || !record(found.function)) return { error: 'Choose a tool in the current menu. ' + GUIDE };
    return { tool: name, description: found.function.description, parameters: found.function.parameters };
}
