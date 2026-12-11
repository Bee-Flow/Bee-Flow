/**
 * A formula that uses a text field as a number: `item.note * 2`, `item.status - 1`,
 * `item.code > 10`. The arithmetic runs on text, gives NaN or a string join, and the screen
 * shows nonsense without an error. Found by walking each parsed formula (goLive/fieldRefs.mts
 * gives the formulas with the table their `item` is a row of) and looking at the operands of
 * the number operators.
 *
 * An error when the app is published (validateAppDefinition without dataRefsAsWarnings), a
 * warning when the draft is saved: the same rule as every other data reference.
 */

import { formulaSitesOf, ITEM_ROOTS } from '../goLive/fieldRefs.mts';
import type { FormulaSite } from '../goLive/fieldRefs.mts';
import { fieldOf, isObject, tableKeyOf, textOf } from '../goLive/defWalk.mts';

type Node = { kind: string; op?: string; a?: Node; b?: Node; cond?: Node; expr?: Node; args?: Node[]; segments?: Array<{ kind: string; v?: unknown; expr?: Node }> };

const NUMBER_OPS = new Set(['-', '*', '/', '%', '^']);
const COMPARE_OPS = new Set(['<', '<=', '>', '>=']);
const TEXT_TYPES = new Set(['text', 'richtext', 'select', 'multiselect', 'user']);

export type FormulaTypeFinding = { table: string; field: string; type: string; expr: string; screenId: string | null; nodeId: string | null; actionId: string | null; path: string };

/** The field an `item.<key>` path names, when the node is one. */
function itemField(node: Node | undefined): string | null {
    const segs = node && node.kind === 'path' ? node.segments ?? [] : [];
    if (segs.length < 2 || segs[0].kind !== 'name' || !ITEM_ROOTS.has(String(segs[0].v)) || segs[1].kind !== 'name') return null;
    return String(segs[1].v);
}

/** The `item` fields this node uses as numbers. */
function numericUses(node: Node): string[] {
    const out: string[] = [];
    const operands = (n: Node): Array<Node | undefined> => [n.a, n.b];
    const isNum = (n: Node | undefined): boolean => !!n && n.kind === 'num';
    if (node.kind === 'unop' && node.op === '-') out.push(...[itemField(node.a)].filter(Boolean) as string[]);
    if (node.kind === 'binop' && NUMBER_OPS.has(String(node.op))) out.push(...operands(node).map(itemField).filter(Boolean) as string[]);
    if (node.kind === 'binop' && (COMPARE_OPS.has(String(node.op)) || node.op === '+')) {
        if (isNum(node.b)) out.push(...[itemField(node.a)].filter(Boolean) as string[]);
        if (isNum(node.a)) out.push(...[itemField(node.b)].filter(Boolean) as string[]);
    }
    return out;
}

function children(node: Node): Node[] {
    const out: Node[] = [];
    for (const k of ['cond', 'a', 'b', 'expr'] as const) if (node[k]) out.push(node[k] as Node);
    for (const s of node.segments ?? []) if (s.expr) out.push(s.expr);
    for (const a of node.args ?? []) out.push(a);
    return out;
}

function findingsOf(site: FormulaSite): FormulaTypeFinding[] {
    if (!site.table) return [];
    const out: FormulaTypeFinding[] = [];
    const visit = (node: Node): void => {
        for (const key of numericUses(node)) {
            const field = fieldOf(site.table, key);
            const type = field ? textOf(field.type) : '';
            if (TEXT_TYPES.has(type)) {
                out.push({ table: tableKeyOf(site.table as never), field: textOf(field?.key) || key, type, expr: site.expr, screenId: site.screenId, nodeId: site.nodeId, actionId: site.actionId, path: site.path });
            }
        }
        for (const child of children(node)) visit(child);
    };
    if (isObject(site.ast)) visit(site.ast as unknown as Node);
    return out;
}

/** Every formula of the definition that uses a text field of the model as a number. */
export function formulaFieldTypeFindings(def: unknown, model: unknown): FormulaTypeFinding[] {
    return formulaSitesOf(def, model).flatMap(findingsOf);
}

type Finding = { code: string; severity: string; path: string; message: string; hint: string };
type Ctx = { pushE: (f: Finding) => void; pushW: (f: Finding) => void; dataRefsAsWarnings?: boolean };

/** validateAppDefinition's check: an error at publish, a warning on a draft save. */
export function checkFormulaFieldTypes(def: unknown, model: unknown, ctx: Ctx): void {
    if (!isObject(model)) return;
    for (const f of formulaFieldTypeFindings(def, model)) {
        const where = f.screenId ? `screen "${f.screenId}"${f.nodeId ? `, component "${f.nodeId}"` : ''}` : `action "${f.actionId}"`;
        const finding = {
            code: 'formula.text_as_number', severity: ctx.dataRefsAsWarnings ? 'warning' : 'error', path: f.path,
            message: `The formula "${f.expr}" (${where}) uses the ${f.type} field "${f.table}.${f.field}" as a number.`,
            hint: `Make "${f.field}" a number field, or convert it in the formula with number(item.${f.field}).`,
        };
        (ctx.dataRefsAsWarnings ? ctx.pushW : ctx.pushE)(finding);
    }
}
