/**
 * The switch step of a field's change route (./fieldChangeRoute.mts): the draft definition reads
 * the new field wherever it read the old one. Written on a copy; answers how many places changed.
 *
 *   slots                    every key a binding, a component prop, a step or a measure names
 *                            (./fieldSlots.mts, the walk ./fieldRefs.mts reads too): what the check
 *                            finds, this writes
 *   aggregate answers        a component bound to an aggregate names its output columns (a chart's
 *                            xKey, a sort on a count): renamed when the groupBy or aggregates entry
 *                            they come from has no `as` and its name follows the field
 *   formulas                 `item.` / `record.` / `row.` in a node bound to the table,
 *                            `records.<tableId>.<x>.<field>` anywhere
 *   measures (the model)     every slot, also of a measure of another table through a relation, and
 *                            the row expression of a measure of the table (switchMeasures)
 *
 * What it cannot move, the code of a code component and a saved test that names the field, is
 * listed by ./fieldChangePlaces.mts, as is anything the walk finds after the switch.
 *
 * Formulas are rewritten token by token (shared/expr/tokens.mjs), so text inside a string literal
 * and a field of another table with the same name are left alone.
 */

import { clauseErrors } from '../dataModel/measureValidate.mts';
import { findTable } from '../../core/dataEngine/measures/measurePaths.mts';
import type { Model as MeasureModel } from '../../core/dataEngine/measures/measurePaths.mts';
import { measureLimit } from '../../core/dataEngine/measures/measureLimits.mts';
import { tokenize } from '../../shared/expr/tokens.mjs';
import { BINDING_KINDS, actionsOf, isObject, listOf, walkNodes, walkSteps } from './defWalk.mts';
import type { Obj } from './defWalk.mts';
import { ITEM_ROOTS } from './fieldRefs.mts';
import { entryAliases, measureSlots, nodeSlots, slotModel, slotOnTable, stepSlots } from './fieldSlots.mts';
import type { AliasSlot, Slot, SlotModel } from './fieldSlots.mts';

export type SwitchSpec = { tableId: string; tableKey: string; from: { id: string; key: string }; to: { key: string } };

const STEP_CHILD_KEYS = ['steps', 'then', 'else', 'branches', 'cases', 'body', 'catch', 'finally'];

type Tok = { t: string; v?: unknown; i: number };

/** Reads a token list: an identifier (optionally a given one), a dot, the start of a path. */
class TokenView {
    readonly tokens: Tok[];
    constructor(tokens: Tok[]) { this.tokens = tokens; }
    isId(k: number, v?: unknown): boolean { return this.tokens[k]?.t === 'ID' && (v === undefined || this.tokens[k].v === v); }
    dot(k: number): boolean { return this.tokens[k]?.t === '.'; }
    /** `k` starts a path (not after a dot) and `k + 1` is a dot. */
    pathStart(k: number): boolean { return (k === 0 || !this.dot(k - 1)) && this.dot(k + 1); }
}

/** `item.<old>` (and the other item roots) at `k`: the index of the field token, or -1. */
function itemRead(view: TokenView, k: number, spec: SwitchSpec): number {
    const root = view.tokens[k];
    if (!view.isId(k) || !ITEM_ROOTS.has(String(root.v)) || !view.pathStart(k)) return -1;
    return view.isId(k + 2, spec.from.key) ? k + 2 : -1;
}

/** `records.<table>.<x>.<old>` at `k`: the index of the field token, or -1. */
function recordsRead(view: TokenView, k: number, spec: SwitchSpec): number {
    if (!view.isId(k, 'records') || !view.pathStart(k)) return -1;
    const table = view.tokens[k + 2];
    if (!view.isId(k + 2) || (table.v !== spec.tableId && table.v !== spec.tableKey)) return -1;
    const t = (j: number): string | undefined => view.tokens[j]?.t;
    // `.*.<old>`, `.<x>.<old>` or `[n].<old>`
    if (view.dot(k + 3) && (t(k + 4) === '*' || view.isId(k + 4)) && view.dot(k + 5) && view.isId(k + 6, spec.from.key)) return k + 6;
    if (t(k + 3) === '[' && t(k + 5) === ']' && view.dot(k + 6) && view.isId(k + 7, spec.from.key)) return k + 7;
    return -1;
}

/** A formula with the old field's reads replaced; `inTable`: `item.` and friends read the table. */
export function switchFormula(expr: string, spec: SwitchSpec, inTable: boolean): string {
    let tokens: Tok[];
    try { tokens = tokenize(expr) as Tok[]; } catch { return expr; }
    const view = new TokenView(tokens);
    const at: number[] = [];
    for (let k = 0; k < tokens.length; k += 1) {
        const item = inTable ? itemRead(view, k, spec) : -1;
        if (item >= 0) at.push(item);
        const rec = recordsRead(view, k, spec);
        if (rec >= 0) at.push(rec);
    }
    let out = expr;
    for (const k of at.sort((a, b) => b - a)) {
        const start = tokens[k].i;
        out = out.slice(0, start) + spec.to.key + out.slice(start + spec.from.key.length);
    }
    return out;
}

class Switcher {
    changed = 0;
    readonly spec: SwitchSpec;
    readonly m: SlotModel;
    constructor(spec: SwitchSpec, m: SlotModel) { this.spec = spec; this.m = m; }

    isOld(v: unknown): boolean { return v === this.spec.from.key || v === this.spec.from.id; }

    /** Every slot of the table that names the old field now names the new one. */
    slots(list: readonly Slot[]): void {
        for (const s of list) if (slotOnTable(s, this.spec.tableId, this.spec.tableKey) && this.isOld(s.field)) { s.set(this.spec.to.key); this.changed += 1; }
    }

    formulas(value: unknown, inTable: boolean): void {
        if (Array.isArray(value)) { value.forEach((v) => this.formulas(v, inTable)); return; }
        if (!isObject(value)) return;
        if (value.kind === 'formula' && typeof value.expr === 'string') {
            const next = switchFormula(value.expr, this.spec, inTable);
            if (next !== value.expr) { value.expr = next; this.changed += 1; }
            return;
        }
        for (const v of Object.values(value)) this.formulas(v, inTable);
    }

    isTable(ref: unknown): boolean { return ref === this.spec.tableId || ref === this.spec.tableKey; }

    /** The table a node's own top-level props bind to, as ./fieldRefs.mts reads it. */
    ownTable(node: Obj): unknown {
        const props = isObject(node.props) ? node.props : {};
        const own = Object.values(props).find((v) => isObject(v) && BINDING_KINDS.has(String(v.kind)) && typeof v.tableId === 'string') as Obj | undefined;
        return own?.tableId;
    }

    /** The slots, and the output columns of an aggregate whose name followed a moved groupBy or aggregates entry. */
    moveWithAliases(fields: readonly Slot[], aliases: readonly AliasSlot[]): void {
        const bindings = [...new Set(aliases.map((a) => a.binding))];
        const before = bindings.map((b) => entryAliases(b));
        this.slots(fields);
        bindings.forEach((b, i) => {
            const after = entryAliases(b);
            const renamed = new Map<string, string>();
            before[i].forEach((name, j) => { if (name && after[j] && after[j] !== name) renamed.set(name, after[j] as string); });
            for (const a of aliases) if (a.binding === b && renamed.has(a.name)) { a.set(renamed.get(a.name) as string); this.changed += 1; }
        });
    }

    node(node: Obj, parents: Obj[]): void {
        const props = isObject(node.props) ? node.props : {};
        const own = this.ownTable(node);
        const context = own ?? [...parents].reverse().map((p) => this.ownTable(p)).find((t) => t !== undefined);
        const { fields, aliases } = nodeSlots(this.m, node);
        this.moveWithAliases(fields, aliases);
        this.formulas(props, this.isTable(context));
    }

    step(step: Obj, path: string): void {
        this.slots(stepSlots(this.m, step, path));
        const own: Obj = {};
        for (const [k, v] of Object.entries(step)) if (!STEP_CHILD_KEYS.includes(k)) own[k] = v;
        this.formulas(own, false);
    }
}

/**
 * The draft with every read and write of the old field moved to the new one, and how many places
 * changed. `model` is the data model the draft reads (its tables and relations, its measures).
 */
export function switchDefinition(def: unknown, spec: SwitchSpec, model: unknown): { definition: Obj; changed: number } {
    const copy = structuredClone(isObject(def) ? def : {}) as Obj;
    const s = new Switcher(spec, slotModel(model));
    walkNodes(copy, ({ node, parents }) => s.node(node, parents));
    for (const [, action] of actionsOf(copy)) walkSteps(action, (step, path) => s.step(step, path));
    return { definition: copy, changed: s.changed };
}

/** A row expression of a measure (`price * quantity`): a bare name is a field of its table. */
export function switchRowExpr(expr: string, spec: SwitchSpec): string {
    let tokens: Tok[];
    try { tokens = tokenize(expr) as Tok[]; } catch { return expr; }
    const view = new TokenView(tokens);
    const at = tokens.map((_, k) => k).filter((k) => view.isId(k, spec.from.key) && (k === 0 || !view.dot(k - 1)) && !view.dot(k + 1));
    let out = expr;
    for (const k of at.reverse()) out = out.slice(0, tokens[k].i) + spec.to.key + out.slice(tokens[k].i + spec.from.key.length);
    return out;
}

/** The measures of a data model that read the old field of the table (also through a relation), moved to the new one (a copy), with their ids. */
export function switchMeasures(model: unknown, spec: SwitchSpec): { model: Obj; moved: string[] } {
    const copy = structuredClone(isObject(model) ? model : {}) as Obj;
    const m = slotModel(copy);
    const moved: string[] = [];
    listOf(copy.measures).forEach((measure, i) => {
        if (!isObject(measure)) return;
        const s = new Switcher(spec, m);
        s.slots(measureSlots(m, measure, `measures[${i}]`));
        const agg = isObject(measure.agg) ? measure.agg : null;
        if (agg && typeof agg.expr === 'string' && s.isTable(measure.table)) {
            const next = switchRowExpr(agg.expr, spec);
            if (next !== agg.expr) { agg.expr = next; s.changed += 1; }
        }
        if (s.changed) moved.push(String(measure.id ?? measure.key));
    });
    return { model: copy, moved };
}

/**
 * A moved measure whose `where` compares the field with a value the new type cannot hold (text
 * "open" against a number): the switch would save a model that does not validate, so it names the
 * measure instead of a general refusal.
 */
export function misfitMeasure(model: Obj, moved: readonly string[]): Obj | null {
    const measures = listOf(model.measures);
    const hops = measureLimit('pathHops', process.env);
    for (const m of measures) {
        if (!isObject(m) || !moved.includes(String(m.id ?? m['key'])) || !Array.isArray(m.where)) continue;
        const table = findTable(model as MeasureModel, m.table);
        if (table && m.where.some((c) => clauseErrors(model as MeasureModel, table, c, 'where', hops).length)) return m;
    }
    return null;
}
