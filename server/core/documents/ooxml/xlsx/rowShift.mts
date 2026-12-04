/**
 * Where rows, ranges and formula references go when rows are inserted on one sheet,
 * the way Excel moves them: everything at or below the insertion point moves down,
 * a range that spans the insertion point grows, a range that ends above it stays.
 *
 *   shiftedRow(r, ins)                    a single row or cell
 *   shiftedRange(range, ins, { extend })  null when it does not change; a bottom row on the row
 *                                         just above the new rows also grows when `extend`
 *   shiftedSqref(sqref, ins, options)     a space-separated list of ranges, null when unchanged
 *   insertRowsInFormula(f, ins, sheet)    the formula with its references to the sheet moved;
 *                                         `sheet` is the one an unprefixed reference means
 *                                         (null where every reference carries its sheet)
 *
 * With `ins.extend`, ranges of two rows or more that end on the row just above the new rows
 * grow over them (a total's SUM(B2:B10) when rows go in above the totals row); without it,
 * such formulas are counted in `report.endingAbove` so the answer can say so. A row pushed
 * past the last row of a sheet, and a 3D reference whose sheets include the changed one, are
 * refused: the caller cannot move them safely.
 */
import { columnLetters, MAX_ROW, parseRange, rangeName, type CellAddress, type CellRange } from './cellRef.mts';
import { XlsxRefusal } from './editContext.mts';
import { tokenizeFormula, type FormulaToken } from './formulaLexer.mts';

export interface RowInsert {
    /** The changed sheet. */
    sheet: string;
    /** The first new row. */
    at: number;
    /** How many rows. */
    by: number;
    /** Ranges ending on row at - 1 grow over the new rows. */
    extend: boolean;
    /** The workbook's sheet names in order (3D references). */
    order: readonly string[];
    report: { endingAbove: string[] };
}

export function shiftedRow(r: number, ins: Pick<RowInsert, 'at' | 'by'>): number {
    if (r < ins.at || r === MAX_ROW) return r;
    if (r + ins.by > MAX_ROW) throw new XlsxRefusal(`Row ${r} would be pushed past the last row a sheet can have.`);
    return r + ins.by;
}

/** True when a range from `top` to `bottom` ends on the row just above the new rows. */
function endsAbove(top: number, bottom: number, ins: Pick<RowInsert, 'at'>): boolean {
    return bottom === ins.at - 1 && top < bottom;
}

function shiftedBottom(top: number, bottom: number, ins: Pick<RowInsert, 'at' | 'by'>, extend: boolean): number {
    if (extend && endsAbove(top, bottom, ins)) return bottom + ins.by;
    return shiftedRow(bottom, ins);
}

export function shiftedRange(range: CellRange, ins: Pick<RowInsert, 'at' | 'by'>, options: { extend?: boolean } = {}): CellRange | null {
    const top = shiftedRow(range.top, ins);
    const bottom = shiftedBottom(range.top, range.bottom, ins, options.extend === true);
    return top === range.top && bottom === range.bottom ? null : { ...range, top, bottom };
}

export function shiftedSqref(sqref: string, ins: Pick<RowInsert, 'at' | 'by'>, options: { extend?: boolean } = {}): string | null {
    let changed = false;
    const out = sqref.split(' ').map((piece) => {
        const range = piece ? parseRange(piece) : null;
        const next = range ? shiftedRange(range, ins, options) : null;
        if (!next) return piece;
        changed = true;
        return rangeName(next);
    });
    return changed ? out.join(' ') : null;
}

export function cellBody(a: CellAddress, row: number): string {
    return `${a.absCol ? '$' : ''}${columnLetters(a.col)}${a.absRow ? '$' : ''}${row}`;
}

export function rowBody(abs: boolean, row: number): string {
    return `${abs ? '$' : ''}${row}`;
}

const same = (a: string, b: string): boolean => a.toLowerCase() === b.toLowerCase();

/**
 * True when the token's reference points into the changed sheet; refuses a 3D reference over it. `doing`: the change,
 * for the refusal ("inserted", "deleted").
 */
export function onSheet(t: FormulaToken, sheet: string | null, ins: Pick<RowInsert, 'sheet' | 'order'>, doing = 'inserted'): boolean {
    const prefix = t.prefix;
    if (!prefix) return sheet !== null && same(sheet, ins.sheet);
    if (prefix.external) return false;
    if (prefix.sheets.length === 1) return same(prefix.sheets[0] as string, ins.sheet);
    const index = (name: string): number => ins.order.findIndex((s) => same(s, name));
    const [a, b] = [index(prefix.sheets[0] as string), index(prefix.sheets[1] as string)];
    const target = index(ins.sheet);
    if (a >= 0 && b >= 0 && target >= Math.min(a, b) && target <= Math.max(a, b)) {
        throw new XlsxRefusal(`A formula reads "${prefix.sheets.join(':')}" across several sheets including "${ins.sheet}"; rows cannot be ${doing} there safely.`);
    }
    return false;
}

export interface Rewrite { start: number; end: number; text: string }

export function prefixOf(formula: string, t: FormulaToken): string {
    return t.prefix ? formula.slice(t.prefix.start, t.prefix.end) : '';
}

/** A range written as two cell tokens around ":" ("B2:B10", "Data!$B$2:$B$10"). */
function pairRewrites(formula: string, a: FormulaToken, b: FormulaToken, ins: RowInsert): Rewrite[] {
    if (a.area?.kind !== 'cell' || b.area?.kind !== 'cell') return [];
    const [first, second] = [a.area.a, b.area.a];
    const top = Math.min(first.row, second.row);
    const bottom = Math.max(first.row, second.row);
    if (!ins.extend && endsAbove(top, bottom, ins)) ins.report.endingAbove.push(formula);
    const nextTop = shiftedRow(top, ins);
    const nextBottom = shiftedBottom(top, bottom, ins, ins.extend);
    const rows = first.row <= second.row ? [nextTop, nextBottom] : [nextBottom, nextTop];
    const out: Rewrite[] = [];
    ([[a, first, rows[0]], [b, second, rows[1]]] as const).forEach(([t, cell, row]) => {
        if (row !== undefined && row !== cell.row) out.push({ start: t.start, end: t.end, text: prefixOf(formula, t) + cellBody(cell, row) });
    });
    return out;
}

function singleRewrite(formula: string, t: FormulaToken, ins: RowInsert): Rewrite[] {
    const area = t.area;
    if (!area || area.kind === 'columns') return [];
    if (area.kind === 'cell') {
        const row = shiftedRow(area.a.row, ins);
        return row === area.a.row ? [] : [{ start: t.start, end: t.end, text: prefixOf(formula, t) + cellBody(area.a, row) }];
    }
    const top = Math.min(area.a.row, area.b.row);
    const bottom = Math.max(area.a.row, area.b.row);
    if (!ins.extend && endsAbove(top, bottom, ins)) ins.report.endingAbove.push(formula);
    const nextTop = shiftedRow(top, ins);
    const nextBottom = shiftedBottom(top, bottom, ins, ins.extend);
    if (nextTop === top && nextBottom === bottom) return [];
    const [aRow, bRow] = area.a.row <= area.b.row ? [nextTop, nextBottom] : [nextBottom, nextTop];
    return [{ start: t.start, end: t.end, text: `${prefixOf(formula, t)}${rowBody(area.a.abs, aRow)}:${rowBody(area.b.abs, bRow)}` }];
}

/** The second cell of a range written "A1:B2" starting at token k, or null. */
export function pairEnd(tokens: readonly FormulaToken[], k: number): FormulaToken | null {
    const [a, colon, b] = [tokens[k], tokens[k + 1], tokens[k + 2]];
    if (colon?.text !== ':' || b?.kind !== 'ref' || b.prefix) return null;
    return a?.area?.kind === 'cell' && b.area?.kind === 'cell' ? b : null;
}

/** The formula with its references to the changed sheet moved; null when none moves. */
export function insertRowsInFormula(formula: string, ins: RowInsert, sheet: string | null): string | null {
    const tokens = tokenizeFormula(formula);
    const rewrites: Rewrite[] = [];
    for (let k = 0; k < tokens.length; k += 1) {
        const t = tokens[k] as FormulaToken;
        if (t.kind !== 'ref') continue;
        const b = pairEnd(tokens, k);
        if (onSheet(t, sheet, ins)) rewrites.push(...(b ? pairRewrites(formula, t, b, ins) : singleRewrite(formula, t, ins)));
        if (b) k += 2;
    }
    return withRewrites(formula, rewrites);
}

/** The formula with the rewrites (in order, not overlapping) applied; null when there are none. */
export function withRewrites(formula: string, rewrites: readonly Rewrite[]): string | null {
    if (!rewrites.length) return null;
    let out = '';
    let at = 0;
    for (const r of rewrites) {
        out += formula.slice(at, r.start) + r.text;
        at = r.end;
    }
    return out + formula.slice(at);
}
