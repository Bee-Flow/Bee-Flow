/**
 * The walks the go-live check shares: every node of every screen (with the screen and the
 * section it sits in), every step of an action (through stepFlow.childStepSlots, so a new
 * container step is walked the day it exists), and the tables of a data model by id and key.
 * Pure functions over a definition and a model; nothing here reads a store.
 */

import { childStepSlots } from '../../shared/appDefinition/stepFlow.mjs';

export type Obj = Record<string, unknown>;

export const isObject = (v: unknown): v is Obj => v !== null && typeof v === 'object' && !Array.isArray(v);
export const listOf = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
export const textOf = (v: unknown): string => (typeof v === 'string' ? v : '');

export type NodeSpot = { screenId: string; sectionId: string | null; node: Obj; parents: Obj[] };

/** Every node of every screen, depth first, with its screen, section and ancestors. */
export function walkNodes(def: unknown, visit: (spot: NodeSpot) => void): void {
    const d = isObject(def) ? def : {};
    for (const screen of listOf(d.screens)) {
        if (!isObject(screen)) continue;
        const screenId = textOf(screen.id);
        for (const section of listOf(screen.sections)) {
            if (!isObject(section)) continue;
            const sectionId = textOf(section.id) || null;
            const walk = (nodes: unknown, parents: Obj[]): void => {
                for (const node of listOf(nodes)) {
                    if (!isObject(node)) continue;
                    visit({ screenId, sectionId, node, parents });
                    walk(node.children, [...parents, node]);
                }
            };
            walk(section.children, []);
        }
    }
}

/** The top-level steps of an action: a sequence's steps, or a bare action as its own step. */
function topSteps(action: unknown): { list: unknown[]; base: string } {
    if (!isObject(action)) return { list: [], base: 'steps' };
    if (action.kind === 'sequence') return { list: listOf(action.steps), base: 'steps' };
    return { list: [action], base: 'action' };
}

const MAX_DEPTH = 12;

/** Every step of an action, with the walker path the run log and the tests use (`steps[0].then[1]`). */
export function walkSteps(action: unknown, visit: (step: Obj, path: string) => void): void {
    const go = (list: unknown[], base: string, depth: number): void => {
        list.forEach((step, i) => {
            if (!isObject(step)) return;
            const path = `${base}[${i}]`;
            visit(step, path);
            if (depth >= MAX_DEPTH) return;
            for (const slot of childStepSlots(step) as Array<{ steps: unknown[]; suffix: string }>) go(slot.steps, `${path}${slot.suffix}`, depth + 1);
        });
    };
    const { list, base } = topSteps(action);
    go(list, base, 1);
}

/** The actions of a definition as [id, action] pairs (own properties, objects only). */
export function actionsOf(def: unknown): Array<[string, Obj]> {
    const actions = isObject(def) && isObject(def.actions) ? def.actions : {};
    return Object.keys(actions).filter((id) => isObject(actions[id])).map((id) => [id, actions[id] as Obj]);
}

export type ModelTable = Obj & { id?: string; key?: string; fields?: unknown };
export type ModelField = Obj & { id?: string; key?: string; type?: string };

export type TableIndex = { byRef: Map<string, ModelTable>; tables: ModelTable[] };

/** The tables of a data model, findable by id or by key. */
export function indexTables(model: unknown): TableIndex {
    const tables = (isObject(model) ? listOf(model.tables) : []).filter(isObject) as ModelTable[];
    const byRef = new Map<string, ModelTable>();
    for (const t of tables) {
        if (typeof t.key === 'string') byRef.set(t.key, t);
        if (typeof t.id === 'string') byRef.set(t.id, t);
    }
    return { byRef, tables };
}

/** The fields of a table. */
export function fieldsOf(table: unknown): ModelField[] {
    return (isObject(table) ? listOf(table.fields) : []).filter(isObject) as ModelField[];
}

/** A field of a table by key or id. */
export function fieldOf(table: unknown, ref: string): ModelField | null {
    return fieldsOf(table).find((f) => f.key === ref || f.id === ref) ?? null;
}

/** The key of a table (its id when it has none). */
export const tableKeyOf = (t: ModelTable): string => textOf(t.key) || textOf(t.id);

/** Every `{ kind: 'formula', expr }` under a value, with the prop path it sits at. */
export function formulasIn(value: unknown, path: string, out: Array<{ expr: string; path: string }> = []): Array<{ expr: string; path: string }> {
    if (Array.isArray(value)) {
        value.forEach((v, i) => formulasIn(v, `${path}[${i}]`, out));
        return out;
    }
    if (!isObject(value)) return out;
    if (value.kind === 'formula' && typeof value.expr === 'string') {
        out.push({ expr: value.expr, path });
        return out;
    }
    for (const [k, v] of Object.entries(value)) formulasIn(v, path ? `${path}.${k}` : k, out);
    return out;
}

/** The binding kinds that read a table: a record, a list of records, an aggregate. */
export const BINDING_KINDS = new Set(['records', 'record', 'aggregate']);

const isBinding = (v: unknown): v is Obj => isObject(v) && BINDING_KINDS.has(String(v.kind)) && typeof v.tableId === 'string';

/**
 * Every binding under a node's props, at any depth (a code component holds its bindings under
 * `values` and `queries`), with the prop path it sits at. A formula is not looked into.
 */
export function bindingsIn(props: unknown, path = 'props', out: Array<{ binding: Obj; path: string }> = []): Array<{ binding: Obj; path: string }> {
    if (Array.isArray(props)) { props.forEach((v, i) => bindingsIn(v, `${path}[${i}]`, out)); return out; }
    if (!isObject(props) || props.kind === 'formula') return out;
    if (isBinding(props)) { out.push({ binding: props, path }); return out; }
    for (const [k, v] of Object.entries(props)) bindingsIn(v, `${path}.${k}`, out);
    return out;
}

/** Every role a definition and its model name (the owner is not a role here). */
export function roleKeysOf(def: unknown, model: unknown): string[] {
    const out = new Set<string>();
    const add = (v: unknown): void => { if (typeof v === 'string' && v) out.add(v); };
    const d = isObject(def) ? def : {};
    const m = isObject(model) ? model : {};
    for (const r of listOf(m.roles)) if (isObject(r)) add(r.key);
    for (const r of listOf(d.roles)) if (isObject(r)) add(r.id);
    const mapping = isObject(m.roleMapping) ? m.roleMapping : {};
    add(mapping.default);
    for (const v of Object.values(isObject(mapping.byGroup) ? mapping.byGroup : {})) add(v);
    for (const t of indexTables(model).tables) for (const k of Object.keys(isObject(t.access) && isObject(t.access.roles) ? t.access.roles : {})) add(k);
    const addGate = (o: unknown): void => { if (isObject(o)) listOf(o.visibleToRoles).forEach(add); };
    for (const s of listOf(d.screens).filter(isObject)) {
        addGate(s);
        listOf(s.sections).forEach(addGate);
    }
    walkNodes(def, ({ node }) => addGate(node));
    out.delete('owner');
    out.delete('public');
    return [...out].sort();
}
