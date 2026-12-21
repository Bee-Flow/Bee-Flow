/** The same section of the definition is used by the inspector and assistant. */
import { appliedDesign, childrenByParent, cleanDesign, designProblems, type VisualPart, type VisualPatch, type VisualDesign } from './visualDesign.mts';

export type Scope = 'shared' | 'instance';
type Pending = { [K in keyof VisualPatch]?: VisualPatch[K] | null };
export type PartChange =
    | { op: 'patch'; id: string; patch: Pending }
    | { op: 'reset'; id: string }
    | { op: 'step'; id: string; by: -1 | 1 }
    | { op: 'add'; id: string; parent: string; tag: NonNullable<VisualPatch['tag']>; text: string };

export function orderedParts(source: VisualPart[], changes: VisualDesign) {
    const groups = new Map<string | undefined, VisualPart[]>();
    const all = [...source, ...Array.from(childrenByParent(changes).values()).flat()];
    for (const part of all) {
        const peers = groups.get(part.parent) ?? [];
        peers.push(part);
        groups.set(part.parent, peers);
    }
    const ordered: (VisualPart & { depth: number; index: number; count: number })[] = [];
    const seen = new Set<string>();
    const visit = (parent: string | undefined, depth: number) => {
        if (depth > 256) return;
        const list = groups.get(parent) ?? [];
        const peers = list.map((part, index) => ({ part, order: changes[part.id]?.order ?? index }));
        peers.sort((a, b) => a.order - b.order);
        for (const [index, { part }] of peers.entries()) {
            if (seen.has(part.id)) continue;
            seen.add(part.id);
            ordered.push({ ...part, depth, index, count: peers.length });
            visit(part.id, depth + 1);
        }
    };
    visit(undefined, 0);
    return ordered;
}

function patchProperties(previous: VisualPatch | undefined, patch: Pending) {
    const next: VisualPatch = { ...previous };
    for (const [key, value] of Object.entries(patch)) {
        if (key === 'parent' || key === 'tag' || key === '__proto__') continue;
        if (value === undefined || value === null) delete next[key as keyof VisualPatch];
        else Object.assign(next, { [key]: value });
    }
    return next;
}

function step(parts: VisualPart[], design: VisualDesign, current: VisualDesign, change: Extract<PartChange, { op: 'step' }>) {
    const ordered = orderedParts(parts, design);
    const at = ordered.find(part => part.id === change.id);
    if (!at) return;
    const peers = ordered.filter(p => p.parent === at.parent);
    if (!peers[at.index + change.by]) return;
    peers.splice(at.index, 1);
    peers.splice(at.index + change.by, 0, at);
    peers.forEach((p, index) => { current[p.id] = { ...current[p.id], order: index }; });
}

/** Null denotes a rejected change. A reset on a newly added part keeps its identity. */
export function editPart(parts: VisualPart[], shared: unknown, local: unknown, scope: Scope, change: PartChange): VisualDesign | null {
    const instance = scope === 'instance';
    const current = appliedDesign(instance ? local : shared, null);
    const design = appliedDesign(shared, instance ? local : null);
    const { id } = change;
    const exists = !!design[id]?.tag || parts.some(p => p.id === id);
    if (change.op === 'add') {
        if (exists) return null;
        current[id] = { tag: change.tag, parent: change.parent, text: change.text };
    } else if (!exists) return null;
    else if (change.op === 'step') step(parts, design, current, change);
    else if (change.op === 'reset') {
        const part = current[id];
        if (part?.tag) current[id] = { tag: part.tag, parent: part.parent };
        else delete current[id];
    } else current[id] = patchProperties(current[id], change.patch);
    return validated(parts, current, instance, shared);
}

function validated(parts: VisualPart[], current: VisualDesign, instance: boolean, shared: unknown) {
    let valid = true;
    const next = cleanDesign(current, () => { valid = false; }, '') || {};
    const applied = instance ? appliedDesign(shared, next) : next;
    return valid && !designProblems(parts, applied).length ? next : null;
}
