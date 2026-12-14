/**
 * The focus packet of a data turn: what "this" and "here" mean, sent with the request (never in the
 * cached front). The view, the table that is open with its steps as short lines, the step the
 * person pointed at, and the profile of the columns after it as counts and ranges.
 *
 *   IN VIEW data · table t1 Invoices [tbl_ab12] · step s3 (derive)
 *   steps s1 from t5 · s2 filter on status · s3 derive amount_excl · s4 join t2
 *   columns after s3 (8,412 rows read)
 *     c1 invoice_no:text filled 8,412 · distinct 8,412
 *     amount_excl:number filled 8,400 · empty 12 · distinct 6,311 · 12.4 to 48210
 *     c8 email:text P filled 8,000 · distinct 7,990
 *     +34 more columns: app_preview_recipe { tableId, upTo } shows them
 *
 * PRIVACY. No row value: a step is its kind and the columns it makes or reads, never a filter value
 * or a formula; a column profile is counts, plus the smallest and largest value of a number or a
 * date column that is not personal. A text column's values (its smallest, largest and most
 * frequent ones) never go in, and a personal column (P) is counts only.
 *
 * SIZE. At most `maxChars` (FOCUS_MAX_CHARS, about 300 tokens): a wide table keeps the columns that
 * fit and says how many were left out and where to read them.
 */

import { columnHandle, handlesOf, tableHandle, tablesOf, type Handles } from './dataDigest.mts';
import { FOCUS_MAX_CHARS } from './dataTurnBudget.mts';
import type { DataView } from './dataPackView.mts';

type Obj = Record<string, unknown>;
const isObject = (v: unknown): v is Obj => v !== null && typeof v === 'object' && !Array.isArray(v);
const arr = (v: unknown): Obj[] => (Array.isArray(v) ? v.filter(isObject) : []);
const str = (v: unknown): string => (typeof v === 'string' ? v : '');

/** One column of a profile as the focus packet takes it (columnProfile.mts ColumnProfile, after profileForAi). */
export type FocusColumn = {
    key: string; type: string; filled: number; empty: number | null; distinct: number;
    min: string | null; max: string | null; personal: string | null;
};
export type FocusProfile = { columns: FocusColumn[]; rows: number; truncated: boolean; leftOut?: number };

export type FocusInput = {
    view: DataView;
    context: Obj | null;
    dataModel: unknown;
    profile?: FocusProfile | null;
    maxChars?: number;
};

/** The types whose smallest and largest values are numbers or dates (never text from a row). */
const RANGED = new Set(['number', 'currency', 'percent', 'integer', 'date', 'datetime']);

const n = (v: number): string => v.toLocaleString('en-US');

/** The columns a step names (a join's table, the fields a filter, group or dedupe reads, the columns a derive makes), never its values. */
function stepText(h: Handles, model: unknown, step: unknown, i: number): string {
    const s = isObject(step) ? step : {};
    const kind = Object.keys(s)[0] ?? 'step';
    const body = s[kind];
    const b = isObject(body) ? body : {};
    const fields = (list: unknown): string => (Array.isArray(list) ? list.filter((x) => typeof x === 'string').slice(0, 3).join(', ') : '');
    let what = '';
    if (kind === 'from' || kind === 'union') what = tableHandle(h, typeof body === 'string' ? body : b.table);
    else if (kind === 'join') what = tableHandle(h, b.table);
    else if (kind === 'derive') what = Object.keys(b).slice(0, 3).join(', ');
    else if (kind === 'filter') what = arr(b.filters).map((f) => str(f.field)).filter(Boolean).slice(0, 3).join(', ');
    else if (kind === 'group' || kind === 'dedupe') what = fields(b.by);
    else if (kind === 'entity') what = fields(b.key);
    return `s${i + 1} ${kind}${what ? ` ${what}` : ''}`;
}

/** A profile column: its handle when the table keeps it as a field, its counts, and a range for a number or a date. */
function columnText(h: Handles, model: unknown, tableId: string, c: FocusColumn): string {
    const handle = columnHandle(h, model, tableId, c.key);
    const name = handle.endsWith(`.${c.key}`) ? c.key : `${handle.slice(handle.indexOf('.') + 1)} ${c.key}`;
    const parts = [`filled ${n(c.filled)}`];
    if (c.empty) parts.push(`empty ${n(c.empty)}`);
    parts.push(`distinct ${n(c.distinct)}`);
    if (!c.personal && RANGED.has(c.type) && c.min !== null && c.max !== null) parts.push(`${c.min} to ${c.max}`);
    return `  ${name}:${c.type}${c.personal ? ' P' : ''} ${parts.join(' · ')}`;
}

/** The head line of the packet: the view, and what in it is open. */
function headLine(h: Handles, model: unknown, input: FocusInput, table: Obj | null): string {
    const ctx = input.context ?? {};
    const parts = [table ? `IN VIEW data · table ${tableHandle(h, table.id)} ${str(table.name) || str(table.key)} [${str(table.id)}]` : `IN VIEW data · ${input.view}`];
    if (typeof ctx.stepIndex === 'number') parts.push(`step s${ctx.stepIndex + 1}${typeof ctx.stepKind === 'string' ? ` (${ctx.stepKind})` : ''}`);
    const measure = typeof ctx.measureId === 'string' ? arr(isObject(model) ? model.measures : []).find((m) => m.id === ctx.measureId || m.key === ctx.measureId) : null;
    if (measure) {
        const mh = h.measure.get(str(measure.id)) ?? h.measure.get(str(measure.key));
        parts.push(`measure ${mh ? `${mh} ` : ''}${str(measure.name) || str(measure.key)} [${str(measure.key) || str(measure.id)}]`);
    }
    if (typeof ctx.sourceId === 'string') parts.push(`source [${ctx.sourceId}]`);
    return parts.join(' · ');
}

/** Push `line` when it fits in what is left; false when it does not. */
function fits(lines: string[], line: string, max: number): boolean {
    const used = lines.reduce((a, l) => a + l.length + 1, 0);
    if (used + line.length + 1 > max) return false;
    lines.push(line);
    return true;
}

/** The profile lines, as many columns as fit, then what was left out. */
function profileLines(of: { h: Handles; model: unknown; tableId: string }, p: FocusProfile, stepAt: string, lines: string[], max: number): void {
    const { h, model, tableId } = of;
    const note = (left: number): string => `  +${left} more column${left === 1 ? '' : 's'}: app_preview_recipe { tableId: "${tableId}" } shows them`;
    if (!fits(lines, `columns after ${stepAt} (${n(p.rows)} rows read${p.truncated ? ', the first only' : ''}; P: counts only)`, max)) return;
    const extra = p.leftOut ?? 0;
    for (const [i, c] of p.columns.entries()) {
        const left = p.columns.length - i + extra;
        const reserve = note(left).length + 1;
        if (!fits(lines, columnText(h, model, tableId, c), max - reserve)) {
            lines.push(note(left));
            return;
        }
    }
    if (extra) lines.push(note(extra));
}

/** The table the context points at, or null. */
function tableInView(model: unknown, ctx: Obj): Obj | null {
    const ref = ctx.tableId;
    return typeof ref === 'string' ? tablesOf(model).find((t) => t.id === ref || t.key === ref) ?? null : null;
}

/** The focus packet's text, at most `maxChars` characters; the caller puts the machine-note prefix in front. */
export function renderFocusPacket(input: FocusInput): string {
    const model = input.dataModel;
    const max = input.maxChars ?? FOCUS_MAX_CHARS;
    const ctx = input.context ?? {};
    const h = handlesOf(model);
    const table = tableInView(model, ctx);
    const lines: string[] = [];
    fits(lines, headLine(h, model, input, table), max);
    const steps = table && isObject(table.recipe) && Array.isArray(table.recipe.steps) ? table.recipe.steps : [];
    if (steps.length) {
        const all = `steps ${steps.map((s, i) => stepText(h, model, s, i)).join(' · ')}`;
        fits(lines, all.length > max / 2 ? `${all.slice(0, Math.floor(max / 2) - 1)}…` : all, max);
    }
    if (table && input.profile && input.profile.columns.length) {
        const at = typeof ctx.stepIndex === 'number' ? `s${Math.min(ctx.stepIndex, steps.length - 1) + 1}` : `s${steps.length || 1}`;
        profileLines({ h, model, tableId: str(table.id) }, input.profile, at, lines, max);
    } else if (table) {
        const cols = arr(table.fields).length;
        fits(lines, `${cols} columns: the digest lists them`, max);
    }
    return lines.join('\n');
}
