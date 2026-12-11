/**
 * Where an app reads or writes each field of its data model: the slots of ./fieldSlots.mts (every
 * key a binding, a component prop or a step names, also through a relation) and formulas (every
 * path a formula reads, through astWalk.collectPaths). The impact of a field change, the go-live
 * check at a model save and the change route all ask it: which screens, actions and formulas use
 * `orders.status`? A reference reads a field the model it is read against has; a prop or column
 * that names something else (an alias, a computed column's name) is no reference.
 *
 * A formula inside a node bound to a table reads that table's fields as `item.<key>` (also
 * `record.` and `row.`); anywhere it reads `records.<tableId>.*.<key>`. A formula that does not
 * parse is left out (the validator names it).
 */

import { createRequire } from 'node:module';
import { collectPaths } from '../../shared/expr/astWalk.mjs';
import { BINDING_KINDS, actionsOf, fieldOf, formulasIn, isObject, tableKeyOf, textOf, walkNodes, walkSteps } from './defWalk.mts';
import type { ModelTable, Obj, TableIndex } from './defWalk.mts';
import { nodeSlots, slotModel, stepSlots } from './fieldSlots.mts';
import type { SlotModel } from './fieldSlots.mts';

const nodeRequire = createRequire(import.meta.url);

/** `prop`: a prop that names a field of the bound table (a board's titleKey, a record detail's fields). */
export type FieldRef = {
    table: string; field: string; via: 'binding' | 'column' | 'formula' | 'step' | 'prop';
    screenId: string | null; nodeId: string | null; actionId: string | null; path: string; expr?: string;
};

export type FormulaSite = {
    expr: string; ast: unknown; table: ModelTable | null;
    screenId: string | null; nodeId: string | null; actionId: string | null; path: string;
};

export const ITEM_ROOTS = new Set(['item', 'record', 'row']);

function parse(expr: string): unknown {
    const { parseExpr } = nodeRequire('../../shared/expr/index.mjs') as { parseExpr: (s: string) => unknown };
    try { return parseExpr(expr); } catch { return null; }
}

/** The first table a node's own props bind to. */
function boundTable(node: Obj, tables: TableIndex): ModelTable | null {
    const props = isObject(node.props) ? node.props : {};
    for (const value of Object.values(props)) {
        if (isObject(value) && BINDING_KINDS.has(String(value.kind)) && typeof value.tableId === 'string') {
            const t = tables.byRef.get(value.tableId);
            if (t) return t;
        }
    }
    return null;
}

type Where = { screenId: string | null; nodeId: string | null; actionId: string | null };
type At = Where & { path: string; expr?: string };

class Collector {
    refs: FieldRef[] = [];
    sites: FormulaSite[] = [];
    readonly m: SlotModel;
    readonly tables: TableIndex;
    constructor(m: SlotModel) { this.m = m; this.tables = m.tables; }

    add(table: ModelTable | null | undefined, field: string, via: FieldRef['via'], at: At): void {
        if (!table) return;
        const def = fieldOf(table, field);
        const name = def ? textOf(def.key) || field : field;
        const { expr, ...where } = at;
        this.refs.push({ table: tableKeyOf(table), field: name, via, ...where, ...(expr === undefined ? {} : { expr }) });
    }

    formula(expr: string, context: ModelTable | null, where: Where, path: string): void {
        const ast = parse(expr);
        if (!ast) return;
        this.sites.push({ expr, ast, table: context, ...where, path });
        for (const p of collectPaths(ast as never)) {
            const parts = p.split('.');
            if (ITEM_ROOTS.has(parts[0]) && parts[1] && context) this.add(context, parts[1], 'formula', { ...where, path, expr });
            if (parts[0] === 'records' && parts[1] && parts[3]) this.add(this.tables.byRef.get(parts[1]), parts[3], 'formula', { ...where, path, expr });
        }
    }
}

function collectNode(c: Collector, screenId: string, node: Obj, parents: Obj[]): void {
    const own = boundTable(node, c.tables);
    const context = own ?? [...parents].reverse().map((p) => boundTable(p, c.tables)).find(Boolean) ?? null;
    const where: Where = { screenId, nodeId: textOf(node.id) || null, actionId: null };
    const props = isObject(node.props) ? node.props : {};
    for (const s of nodeSlots(c.m, node).fields) c.add(s.table, s.field, s.via === 'measure' ? 'binding' : s.via, { ...where, path: s.path });
    for (const f of formulasIn(props, 'props')) c.formula(f.expr, context, where, f.path);
}

function collectAction(c: Collector, actionId: string, action: Obj): void {
    walkSteps(action, (step, path) => {
        const where: Where = { screenId: null, nodeId: null, actionId };
        for (const s of stepSlots(c.m, step, path)) c.add(s.table, s.field, 'step', { ...where, path: s.path });
        const own: Obj = { ...step };
        for (const k of ['steps', 'then', 'else', 'branches', 'cases', 'body', 'catch', 'finally']) delete own[k];
        for (const f of formulasIn(own, path)) c.formula(f.expr, null, where, f.path);
    });
}

function collect(def: unknown, model: unknown): Collector {
    const c = new Collector(slotModel(model));
    walkNodes(def, ({ screenId, node, parents }) => collectNode(c, screenId, node, parents));
    for (const [id, action] of actionsOf(def)) collectAction(c, id, action);
    return c;
}

/** Every place the definition reads or writes a field of the model. */
export function fieldRefsOf(def: unknown, model: unknown): FieldRef[] {
    return collect(def, model).refs;
}

/** Every formula of the definition, parsed, with the table its `item` is a row of. */
export function formulaSitesOf(def: unknown, model: unknown): FormulaSite[] {
    return collect(def, model).sites;
}

/** The references grouped by `table.field`. */
export function refsByField(refs: FieldRef[]): Map<string, FieldRef[]> {
    const out = new Map<string, FieldRef[]>();
    for (const r of refs) {
        const k = `${r.table}.${r.field}`;
        const list = out.get(k) ?? [];
        list.push(r);
        out.set(k, list);
    }
    return out;
}

/** The screens a set of references sits on (a reference in an action counts for every screen that wires it). */
export function screensOfRefs(def: unknown, refs: FieldRef[]): string[] {
    const { nodeActionRefs } = nodeRequire('../nodeActionRefs.mts') as typeof import('../nodeActionRefs.mts');
    const out = new Set<string>();
    const actions = new Set<string>();
    for (const r of refs) {
        if (r.screenId) out.add(r.screenId);
        if (r.actionId) actions.add(r.actionId);
    }
    if (actions.size) {
        walkNodes(def, ({ screenId, node }) => {
            if (nodeActionRefs(node).some((ref) => actions.has(ref.actionId))) out.add(screenId);
        });
    }
    return [...out].sort();
}
