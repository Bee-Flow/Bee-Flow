/**
 * The "cells" view of a worksheet: every cell that holds a value or formula in a
 * range, row by row, with its value (strings resolved, dates as ISO text through
 * the number format and date system), formula (a shared one as it reads in that
 * cell, an array one marked), number format and style index. Hidden rows and
 * columns are marked. Paged: at most OFFICE_INSPECT_MAX_ROWS rows and
 * OFFICE_INSPECT_MAX_CHARS characters per page; `nextCursor` (a row number) asks
 * for the next page. Only the rows of the page are kept from the streaming pass.
 */
import { MAX_COL, MAX_ROW, parseRange, rangeName, type CellRange } from './cellRef.mts';
import { readCell, type CellReading, type ReadEnv } from './cellRead.mts';
import { scanSheet, type RowInfo, type SheetScan } from './sheetScan.mts';
import { rowsAfter } from './sheetWriter.mts';
import { attributeValue, childElements, firstChild } from '../xmlSpans.mts';

export interface CellsRow {
    row: number;
    hidden?: true;
    cells: Array<CellReading & { hiddenColumn?: true }>;
}

export interface CellsView {
    sheet: string;
    range: string | null;
    rows: CellsRow[];
    nextCursor?: string;
}

export interface CellsRequest {
    sheet: string;
    part: string;
    source: string;
    range?: unknown;
    cursor?: unknown;
    maxRows: number;
    maxChars: number;
    envOf: (scan: SheetScan) => ReadEnv;
}

export function hiddenColumnSet(scan: SheetScan): (col: number) => boolean {
    const cols = firstChild(scan.root, 'cols');
    const spans = (cols ? childElements(cols, 'col') : [])
        .filter((el) => attributeValue(el, 'hidden') === '1' || attributeValue(el, 'hidden') === 'true')
        .map((el) => ({ min: Number(attributeValue(el, 'min')), max: Number(attributeValue(el, 'max')) }));
    return (col) => spans.some((s) => col >= s.min && col <= s.max);
}

function askedRange(raw: unknown): CellRange | null | 'invalid' {
    if (raw === undefined || raw === null || raw === '') return null;
    return typeof raw === 'string' ? parseRange(raw) ?? 'invalid' : 'invalid';
}

function clamp(asked: CellRange, data: CellRange | null): CellRange {
    if (!data || (asked.bottom !== MAX_ROW && asked.right !== MAX_COL)) return asked;
    return { top: asked.top, left: asked.left, bottom: Math.min(asked.bottom, data.bottom), right: Math.min(asked.right, data.right) };
}

function rowEntry(row: RowInfo, range: CellRange, env: ReadEnv, hiddenCol: (col: number) => boolean): CellsRow {
    const cells = row.cells.filter((c) => c.hasData && c.col >= range.left && c.col <= range.right).map((c) => {
        const reading: CellReading & { hiddenColumn?: true } = readCell(c, env);
        if (hiddenCol(c.col)) reading.hiddenColumn = true;
        return reading;
    });
    const hidden = attributeValue(row.el, 'hidden');
    return hidden === '1' || hidden === 'true' ? { row: row.r, hidden: true, cells } : { row: row.r, cells };
}

/** The number of the first row after `row` that is still in the range, or null. */
function rowAfter(scan: SheetScan, row: number, range: CellRange): number | null {
    const next = scan.rowIndex[rowsAfter(scan, row)];
    return next && next.r <= range.bottom ? next.r : null;
}

/** The rows of one page, or a sentence when the range cannot be read. */
export function cellsView(req: CellsRequest): CellsView | string {
    const asked = askedRange(req.range);
    if (asked === 'invalid') return `"${String(req.range)}" is not a range such as A1:H60.`;
    const cursor = Number(req.cursor);
    const first = Math.max(asked?.top ?? 1, Number.isInteger(cursor) ? cursor : 1);
    let kept = 0;
    const scan = scanSheet(req.source, {
        partName: req.part,
        wantRow: (r) => r >= first && (!asked || r <= asked.bottom) && (req.maxRows === 0 || (kept += 1) <= req.maxRows),
    });
    const range = asked ? clamp(asked, scan.data) : scan.data;
    if (!range) return { sheet: req.sheet, range: null, rows: [] };
    const env = req.envOf(scan);
    const hiddenCol = hiddenColumnSet(scan);
    const rows: CellsRow[] = [];
    let chars = 0;
    let last = first - 1;
    for (const r of [...scan.rows.keys()].sort((a, b) => a - b)) {
        if (r > range.bottom) break;
        const entry = rowEntry(scan.rows.get(r) as RowInfo, range, env, hiddenCol);
        const size = JSON.stringify(entry).length;
        if (req.maxChars > 0 && rows.length && chars + size > req.maxChars) break;
        if (entry.cells.length || entry.hidden) rows.push(entry);
        chars += size;
        last = r;
    }
    const view: CellsView = { sheet: req.sheet, range: rangeName(range), rows };
    const next = rowAfter(scan, last, range);
    if (next !== null) view.nextCursor = String(next);
    return view;
}
