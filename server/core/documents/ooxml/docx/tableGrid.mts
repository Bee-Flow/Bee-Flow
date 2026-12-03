/**
 * The grid of a Word table: rows, and the cells of a row by grid column, with
 * horizontally merged cells (w:gridSpan), cells skipped before a row
 * (w:gridBefore) and vertically merged continuation cells (w:vMerge) marked.
 */
import type { XmlElement } from '../xmlSpans.mts';
import { W_NS, wAttr, wChild, wChildren } from './wordXml.mts';

export interface GridCell {
    tc: XmlElement;
    /** 1-based first grid column. */
    column: number;
    span: number;
    /** A cell that continues the vertical merge of the cell above. */
    continuesAbove: boolean;
}

export function tableRows(tbl: XmlElement): XmlElement[] {
    return wChildren(tbl, 'tr');
}

function numberValue(el: XmlElement | undefined, fallback: number): number {
    const n = el ? Number(wAttr(el, 'val')) : Number.NaN;
    return Number.isInteger(n) && n > 0 ? n : fallback;
}

export function rowCells(tr: XmlElement): GridCell[] {
    let column = 1 + numberValue(wChild(wChild(tr, 'trPr'), 'gridBefore'), 0);
    const out: GridCell[] = [];
    for (const tc of wChildren(tr, 'tc')) {
        const tcPr = wChild(tc, 'tcPr');
        const span = numberValue(wChild(tcPr, 'gridSpan'), 1);
        const vMerge = wChild(tcPr, 'vMerge');
        out.push({ tc, column, span, continuesAbove: Boolean(vMerge && wAttr(vMerge, 'val') !== 'restart') });
        column += span;
    }
    return out;
}

/** The number of grid columns: the table grid, or the widest row when the grid is missing. */
export function columnCount(tbl: XmlElement): number {
    const grid = wChildren(wChild(tbl, 'tblGrid') ?? tbl, 'gridCol').length;
    if (grid) return grid;
    let widest = 0;
    for (const tr of tableRows(tbl)) {
        const cells = rowCells(tr);
        const last = cells[cells.length - 1];
        if (last) widest = Math.max(widest, last.column + last.span - 1);
    }
    return widest;
}

/** The cell covering a 1-based grid column of a row. */
export function cellAt(tr: XmlElement, column: number): GridCell | undefined {
    return rowCells(tr).find((c) => column >= c.column && column < c.column + c.span);
}

/** True when the cell holds a table of its own. */
export function hasNestedTable(tc: XmlElement): boolean {
    return tc.children.some((c) => c.kind === 'element' && c.uri === W_NS && c.local === 'tbl');
}
