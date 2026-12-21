/** Changes without a selectable canvas id, shared by live and restored chat.
 * Never save a project path, the contents of a file, or a previous field value here. */
import { sameJsonValue } from '../format/sameJsonValue.mjs';

const AREAS = ['parts', 'appearance', 'details', 'values', 'access', 'screens', 'layout', 'actions'] as const;
export type DesignArea = typeof AREAS[number];

type Obj = Record<string, unknown>;
const object = (v: unknown): v is Obj => !!v && typeof v === 'object' && !Array.isArray(v);
const list = (v: unknown) => Array.isArray(v) ? v.filter(object) : [];
const keys = (v: unknown) => object(v) ? Object.keys(v) : [];
const source = (v: unknown) => object(v) ? v.tree : undefined;

export function savedDesignAreas(value: unknown): DesignArea[] {
    return Array.isArray(value) ? AREAS.filter(k => value.includes(k)) : [];
}

/** A child moved, disappeared or changed parent. Adding children is already
 * reflected in the id list, so compare only the order of the original set. */
function layout(nodes: unknown, children: 'sections' | 'children', groups: Map<string, string[]>) {
    for (const node of list(nodes)) {
        const nested = list(node[children]);
        if (typeof node.id === 'string' && nested.length) {
            groups.set(node.id, nested.flatMap(n => typeof n.id === 'string' ? [n.id] : []));
        }
        layout(nested, 'children', groups);
    }
    return groups;
}

function changedLayout(before: unknown, after: unknown): 'screens' | 'layout' | undefined {
    if (before === after) return;
    const remaining = new Set(list(after).map(s => s.id));
    if (list(before).some(s => !remaining.has(s.id))) return 'screens';
    const current = layout(after, 'sections', new Map());
    for (const [parent, ids] of layout(before, 'sections', new Map())) {
        const old = new Set(ids);
        const retained = current.get(parent)?.filter(id => old.has(id));
        if (!sameJsonValue(ids, retained)) return 'layout';
    }
}

/** Ignore new build receipts when the underlying project has not changed. */
export function designAreas(before: unknown, after: unknown): DesignArea[] {
    if (!object(before) || !object(after)) return [];
    const changed = (...names: string[]) => names.some(key => !sameJsonValue(before[key], after[key]));
    const out: DesignArea[] = [];
    if (source(before.code) !== source(after.code) || changed('codeComponents')) out.push('parts');
    if (changed('design', 'theme')) out.push('appearance');
    if (changed('meta', 'homeScreenId')) out.push('details');
    if (changed('variables')) out.push('values');
    if (changed('roles')) out.push('access');
    const moved = changedLayout(before.screens, after.screens);
    if (moved) out.push(moved);
    const remaining = new Set(keys(after.actions));
    if (keys(before.actions).some(key => !remaining.has(key))) out.push('actions');
    return out;
}
