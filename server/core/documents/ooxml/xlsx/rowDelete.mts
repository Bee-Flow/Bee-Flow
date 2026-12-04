/**
 * Where rows, ranges and formula references go when rows are deleted on one sheet, the way
 * Excel moves them (the mirror of ./rowShift.mts): rows below the deleted ones move up, a
 * range that spans the deleted rows shrinks, a range that lies wholly inside them is gone, and
 * a formula reference to a gone cell or range becomes #REF! (Staff!B3 -> Staff!#REF!).
 *
 *   deletedRow(r, del)                  the row's new number, null when it is deleted
 *   deletedRange(range, del)            null when it does not change, 'gone' when wholly deleted
 *   deletedSqref(sqref, del)            a space-separated list of ranges: null when unchanged,
 *                                       '' when every piece is gone
 *   deleteRowsInFormula(f, del, sheet)  the formula with its references to the sheet moved;
 *                                       `sheet` is the one an unprefixed reference means
 *
 * A 3D reference whose sheets include the changed one is refused, as for an insert. The formulas
 * that now read #REF! are counted in `report.refs` so the answer can say so.
 */
import { MAX_ROW, parseRange, rangeName, type CellRange } from './cellRef.mts';
import { tokenizeFormula, type FormulaToken } from './formulaLexer.mts';
import { cellBody, onSheet, pairEnd, prefixOf, rowBody, withRewrites, type Rewrite } from './rowShift.mts';

export interface RowDelete {
    /** The changed sheet. */
    sheet: string;
    /** The first deleted row. */
    at: number;
    /** How many rows. */
    by: number;
    /** The workbook's sheet names in order (3D references). */
    order: readonly string[];
    report: { refs: string[] };
}

type Span = Pick<RowDelete, 'at' | 'by'>;

export function deletedRow(r: number, del: Span): number | null {
    if (r < del.at) return r;
    if (r < del.at + del.by) return null;
    return r === MAX_ROW ? r : r - del.by;
}

/** The rows a range from `top` to `bottom` covers after the delete, or 'gone'. */
export function deletedRows(top: number, bottom: number, del: Span): { top: number; bottom: number } | 'gone' {
    const end = del.at + del.by;
    if (top >= del.at && bottom < end) return 'gone';
    const nextTop = top < del.at ? top : (deletedRow(top, del) ?? del.at);
    const nextBottom = bottom < del.at ? bottom : (deletedRow(bottom, del) ?? del.at - 1);
    return { top: nextTop, bottom: nextBottom };
}

export function deletedRange(range: CellRange, del: Span): CellRange | 'gone' | null {
    const rows = deletedRows(range.top, range.bottom, del);
    if (rows === 'gone') return 'gone';
    return rows.top === range.top && rows.bottom === range.bottom ? null : { ...range, ...rows };
}

export function deletedSqref(sqref: string, del: Span): string | null {
    let changed = false;
    const out: string[] = [];
    for (const piece of sqref.split(' ')) {
        const range = piece ? parseRange(piece) : null;
        const next = range ? deletedRange(range, del) : null;
        if (next === 'gone') changed = true;
        else if (next) {
            changed = true;
            out.push(rangeName(next));
        } else out.push(piece);
    }
    return changed ? out.filter(Boolean).join(' ') : null;
}

const REF = '#REF!';

/** A range written as two cell tokens around ":" ("B2:B10", "Data!$B$2:$B$10"). */
function pairRewrites(formula: string, a: FormulaToken, b: FormulaToken, del: RowDelete): Rewrite[] {
    if (a.area?.kind !== 'cell' || b.area?.kind !== 'cell') return [];
    const [first, second] = [a.area.a, b.area.a];
    const rows = deletedRows(Math.min(first.row, second.row), Math.max(first.row, second.row), del);
    if (rows === 'gone') return [{ start: a.start, end: b.end, text: prefixOf(formula, a) + REF }];
    const [rowA, rowB] = first.row <= second.row ? [rows.top, rows.bottom] : [rows.bottom, rows.top];
    const out: Rewrite[] = [];
    ([[a, first, rowA], [b, second, rowB]] as const).forEach(([t, cell, row]) => {
        if (row !== cell.row) out.push({ start: t.start, end: t.end, text: prefixOf(formula, t) + cellBody(cell, row) });
    });
    return out;
}

function singleRewrite(formula: string, t: FormulaToken, del: RowDelete): Rewrite[] {
    const area = t.area;
    if (!area || area.kind === 'columns') return [];
    if (area.kind === 'cell') {
        const row = deletedRow(area.a.row, del);
        if (row === area.a.row) return [];
        return [{ start: t.start, end: t.end, text: prefixOf(formula, t) + (row === null ? REF : cellBody(area.a, row)) }];
    }
    const rows = deletedRows(Math.min(area.a.row, area.b.row), Math.max(area.a.row, area.b.row), del);
    if (rows === 'gone') return [{ start: t.start, end: t.end, text: prefixOf(formula, t) + REF }];
    const [aRow, bRow] = area.a.row <= area.b.row ? [rows.top, rows.bottom] : [rows.bottom, rows.top];
    if (aRow === area.a.row && bRow === area.b.row) return [];
    return [{ start: t.start, end: t.end, text: `${prefixOf(formula, t)}${rowBody(area.a.abs, aRow)}:${rowBody(area.b.abs, bRow)}` }];
}

/** The formula with its references to the changed sheet moved; null when none moves. */
export function deleteRowsInFormula(formula: string, del: RowDelete, sheet: string | null): string | null {
    const tokens = tokenizeFormula(formula);
    const rewrites: Rewrite[] = [];
    for (let k = 0; k < tokens.length; k += 1) {
        const t = tokens[k] as FormulaToken;
        if (t.kind !== 'ref') continue;
        const b = pairEnd(tokens, k);
        if (onSheet(t, sheet, del, 'deleted')) rewrites.push(...(b ? pairRewrites(formula, t, b, del) : singleRewrite(formula, t, del)));
        if (b) k += 2;
    }
    if (rewrites.some((r) => r.text.endsWith(REF))) del.report.refs.push(formula);
    return withRewrites(formula, rewrites);
}
