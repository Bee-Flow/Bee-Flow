/**
 * One cell of the file panel's grid (./gridView.mts): its shown text, its look, and what the
 * sheet's conditional formatting adds to it.
 *
 *   gridCell(cell, ctx)   GridCell | null (nothing to draw)
 *
 * A formula without a stored result (written by a program that does not compute, or made
 * stale by an edit) is computed by the product's formula engine (./formulaEval.mts); one it
 * cannot compute keeps its formula as its text, with `pending`, so it never looks empty.
 */
import { rawValue, readCell, type RawValue, type ReadEnv } from './cellRead.mts';
import type { Edge, Look } from './cellLook.mts';
import type { ConditionalLooks } from './conditionalLooks.mts';
import { displayText } from './displayValue.mts';
import type { DisplayLocale } from './displayLocale.mts';
import type { EvalValue, FormulaModel } from './formulaEval.mts';
import type { WorkbookReader } from './reader.mts';
import type { CellInfo } from './sheetScan.mts';
import { firstChild } from '../xmlSpans.mts';

export interface GridCell {
    r: number;
    c: number;
    text: string;
    formula?: string;
    /** A formula the product could not compute: `text` is the formula, Excel computes it when the file is opened. */
    pending?: true;
    bold?: true; italic?: true; underline?: true; strike?: true;
    font?: string; size?: number;
    color?: string; fill?: string;
    align?: 'center' | 'right' | 'justify';
    vAlign?: 'top' | 'center';
    wrap?: true;
    indent?: number;
    border?: Partial<Record<'top' | 'right' | 'bottom' | 'left', Edge>>;
    /** A data bar: its length as a share of the cell's width, and its colour. */
    bar?: { width: number; color: string };
}

export interface GridCellContext {
    reader: WorkbookReader;
    env: ReadEnv;
    part: string;
    loc: DisplayLocale | undefined;
    /** The sheet's formulas computed, made on first use. */
    model: () => FormulaModel;
    cf: ConditionalLooks;
}

function alignOf(look: Look, kind: string): GridCell['align'] | undefined {
    const h = look.horizontal;
    if (h === 'center' || h === 'centerContinuous') return 'center';
    if (h === 'right') return 'right';
    if (h === 'justify' || h === 'distributed') return 'justify';
    if (h) return undefined;
    if (kind === 'number' || kind === 'date') return 'right';
    return kind === 'boolean' || kind === 'error' ? 'center' : undefined;
}

const rawOf = (v: EvalValue): RawValue => ({ kind: v.kind, value: v.value });

function evalOf(raw: RawValue): EvalValue | null {
    if (raw.value === null || raw.kind === 'empty' || raw.kind === 'date') return null;
    if (raw.kind === 'number') return { kind: 'number', value: Number(raw.value) };
    if (raw.kind === 'boolean') return { kind: 'boolean', value: Boolean(raw.value) };
    return { kind: raw.kind === 'error' ? 'error' : 'string', value: String(raw.value) };
}

/** What the conditional formatting adds over the cell's own look. */
function conditionalPart(look: Look, cf: ReturnType<ConditionalLooks['at']>): Partial<GridCell> {
    if (!cf) return {};
    const over = cf.look;
    const out: Partial<GridCell> = {};
    for (const key of ['bold', 'italic', 'underline', 'strike'] as const) if (over[key]) out[key] = true;
    if (over.color) out.color = over.color;
    if (over.fill) out.fill = over.fill;
    if (over.border) out.border = { ...look.border, ...over.border };
    if (cf.bar) out.bar = cf.bar;
    return out;
}

/** The cell with the parts of its look the grid draws, conditional formatting on top. */
function withLook(out: GridCell, look: Look, align: GridCell['align'] | undefined, cf: ReturnType<ConditionalLooks['at']>): GridCell {
    const own: Partial<GridCell> = {
        bold: look.bold, italic: look.italic, underline: look.underline, strike: look.strike, wrap: look.wrap,
        font: look.font, size: look.size, color: look.color, fill: look.fill, align,
        vAlign: look.vertical === 'top' || look.vertical === 'center' ? look.vertical : undefined, indent: look.indent, border: look.border,
    };
    for (const [key, value] of Object.entries({ ...own, ...conditionalPart(look, cf) })) if (value !== undefined) (out as unknown as Record<string, unknown>)[key] = value;
    return out;
}

/** The value a cell shows: its own or stored one, else the computed result of its formula; `pending` when there is none. */
function shownValue(cell: CellInfo, ctx: GridCellContext, hasFormula: boolean): { raw: RawValue; pending: boolean } {
    const raw = rawValue(cell, ctx.env);
    if (!hasFormula || raw.kind !== 'empty') return { raw, pending: false };
    const computed = ctx.model().results(ctx.part)?.get(`${cell.row}:${cell.col}`) ?? null;
    return computed ? { raw: rawOf(computed), pending: false } : { raw, pending: true };
}

export function gridCell(cell: CellInfo, ctx: GridCellContext): GridCell | null {
    const look = ctx.reader.looks.of(cell.style);
    const hasFormula = Boolean(firstChild(cell.el, 'f'));
    const formula = hasFormula ? readCell(cell, ctx.env).formula : undefined;
    const { raw, pending } = shownValue(cell, ctx, hasFormula);
    const text = pending ? `=${formula ?? ''}` : displayText(raw, look, ctx.reader.wb.date1904, ctx.loc);
    const cf = ctx.cf.empty ? null : ctx.cf.at(cell.row, cell.col, pending ? null : evalOf(raw));
    if (!text && !look.fill && !look.border && !hasFormula && !cf) return null;
    const out: GridCell = { r: cell.row, c: cell.col, text };
    if (formula) out.formula = `=${formula}`;
    if (pending) out.pending = true;
    return withLook(out, look, alignOf(look, pending ? 'string' : raw.kind), cf);
}
