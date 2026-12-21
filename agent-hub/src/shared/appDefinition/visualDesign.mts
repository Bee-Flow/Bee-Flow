/**
 * The small, portable vocabulary for a React component's editable parts.
 * Definition and placement use the same representation. No markup, CSS strings,
 * scripts or record data cross this boundary as an edit.
 */
import { validInputs, type InputMap } from './visualInputs.mts';

export interface VisualPart {
    id: string;
    /** Original JSX element for a distinct call site within a component. */
    source?: string;
    tag: string;
    parent?: string;
    label?: string;
    text?: string;
    repeated?: boolean;
    children?: boolean;
}
export interface VisualPatch {
    /** Present together only for an element added in Studio. */
    tag?: 'span' | 'p' | 'h2' | 'button' | 'input' | 'div';
    parent?: string;
    text?: string;
    field?: string;
    when?: string;
    event?: string;
    inputs?: InputMap;
    target?: string;
    color?: string;
    background?: string;
    fontSize?: number;
    weight?: number;
    padding?: number;
    radius?: number;
    gap?: number;
    align?: 'left' | 'center' | 'right';
    direction?: 'row' | 'column';
    width?: 'auto' | 'full';
    compact?: boolean;
    order?: number;
    hidden?: boolean;
    removed?: boolean;
}

export type VisualDesign = Record<string, VisualPatch>;
type Push = (code: string, path: string, message: string) => void;

const choices: Record<string, readonly string[]> = {
    tag: ['span', 'p', 'h2', 'button', 'input', 'div'],
    align: ['left', 'center', 'right'],
    direction: ['row', 'column'],
    width: ['auto', 'full'],
};
const numeric: Record<string, [number, number]> = {
    fontSize: [8, 160], weight: [100, 900], padding: [0, 192], gap: [0, 160], radius: [0, 999], order: [-1000000, 1000000],
};
export const visualId = (id: unknown): id is string =>
    typeof id === 'string' && id.length > 0 && id.length <= 320 && /^[A-Za-z][A-Za-z0-9_-]*$/u.test(id) && !Object.hasOwn(Object.prototype, id);

function accepted(key: string, value: unknown): boolean {
    if (Object.hasOwn(choices, key)) return typeof value === 'string' && choices[key].includes(value);
    if (Object.hasOwn(numeric, key)) return withinRange(key, value);
    if (key === 'inputs') return validInputs(value);
    if (key === 'parent') return visualId(value);
    if (key === 'text') return typeof value === 'string' && value.length <= 4000;
    if (key === 'hidden' || key === 'removed' || key === 'compact') return typeof value === 'boolean';
    if (key === 'color' || key === 'background') return typeof value === 'string' && /^#[\da-fA-F]{6}$/u.test(value);
    return validBinding(key, value);
}

function withinRange(key: string, value: unknown): boolean {
    const [min, max] = numeric[key];
    return typeof value === 'number' && Number.isFinite(value) && value >= min && value <= max;
}

function validBinding(key: string, value: unknown): boolean {
    return ['field', 'event', 'target', 'when'].includes(key) && typeof value === 'string' && value.length <= 180
        && (value === '' || /^[a-zA-Z0-9_.-]+$/u.test(value));
}

const obj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);

function cleanPatch(value: unknown): VisualPatch | null {
    if (!obj(value)) return null;
    const patch: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value)) {
        if (!accepted(k, v)) return null;
        patch[k] = v;
    }
    return Boolean(patch.tag) === Boolean(patch.parent) ? patch as VisualPatch : null;
}

export function cleanDesign(raw: unknown, push: Push, path: string): VisualDesign | undefined {
    if (raw === undefined || raw === null) return undefined;
    if (!obj(raw) || Object.keys(raw).length > 4000) {
        push('design.invalid', path, 'A component design is a map of part ids to their changes.');
        return undefined;
    }
    const out: VisualDesign = {};
    for (const [key, val] of Object.entries(raw)) {
        const patch = cleanPatch(val);
        if (!visualId(key) || !patch || patch.parent === key) {
            push('design.part_invalid', `${path}.${key}`, 'Check the part id, editable properties and parent.');
        } else if (Object.keys(patch).length) out[key] = patch;
    }
    return Object.keys(out).length ? out : undefined;
}

/** A local property always wins. Clearing it restores the shared value. */
export function appliedDesign(shared: unknown, local: unknown): VisualDesign {
    const changes: VisualDesign = cleanDesign(shared, () => {}, '') || {};
    const instance = cleanDesign(local, () => {}, '') || {};
    for (const [id, patch] of Object.entries(instance)) changes[id] = { ...changes[id], ...patch };
    return changes;
}

/** Parent ids form a tree; orphaned edits are rejected, never applied to a different part. */
export function designProblems(parts: VisualPart[], design: VisualDesign): string[] {
    const source = new Set(parts.map(p => p.id));
    const containers = new Set(parts.filter(p => p.children).map(p => p.id));
    const bad: string[] = [];
    for (const [id, patch] of Object.entries(design)) {
        if (!patch.tag) {
            if (!source.has(id)) bad.push(id);
            continue;
        }
        let parent = patch.parent;
        let depth = 0;
        while (parent && depth < 24 && design[parent]?.tag === 'div') {
            depth++;
            parent = design[parent]?.parent;
        }
        if (!parent || !containers.has(parent) || source.has(id)) bad.push(id);
    }
    return bad;
}

export function childrenByParent(design: VisualDesign) {
    const map = new Map<string, VisualPart[]>();
    for (const [id, change] of Object.entries(design)) {
        if (!change.tag || !change.parent) continue;
        const list = map.get(change.parent) || [];
        list.push({ id, tag: change.tag, parent: change.parent, children: change.tag === 'div' });
        map.set(change.parent, list);
    }
    return map;
}
