/**
 * The "cells" view of a workbook as compact text (the lines of ./cellLines.mts):
 *
 *   { view: 'cells' }                                 a summary first (./workbookSummary.mts)
 *   { view: 'cells', range: 'Data!B2:D9' }            the rows of that range ("B2:D9" with sheet)
 *   { view: 'cells', refs: ['Data!A1:D1', 'Data!F:F'] }   several ranges, one block each
 *   fields: ['format']                                each cell's look as a key and one legend line
 *   cursor                                            from an earlier page's nextCursor
 *
 * Whole columns and rows are limited to the part of the sheet holding data. A page holds at
 * most OFFICE_INSPECT_MAX_ROWS rows and OFFICE_INSPECT_MAX_CHARS characters; nextCursor
 * ("<block>:<row>") reads on. Nothing is changed.
 */
import type { CellRange } from './cellRef.mts';
import { hiddenColumnsIn, PENDING_NOTE, rowLine, StyleLegend } from './cellLines.mts';
import { hiddenColumnSet } from './inspectCells.mts';
import type { WorkbookReader, Worksheet } from './reader.mts';
import { parseSheetRef, sheetRef, usedPart } from './sheetRef.mts';
import { scanSheet, type RowInfo, type SheetScan } from './sheetScan.mts';
import { workbookSummary } from './workbookSummary.mts';

export interface CellsTextArgs {
    sheet?: unknown;
    range?: unknown;
    refs?: unknown;
    fields?: unknown;
    cursor?: unknown;
}

export interface CellsTextResult {
    view: 'cells';
    text: string;
    nextCursor?: string;
    error?: string;
}

interface Target { sheet: Worksheet; range: CellRange | null }

function targetsOf(reader: WorkbookReader, args: CellsTextArgs): Target[] | string {
    const raw = Array.isArray(args.refs) && args.refs.length ? args.refs : args.range !== undefined && args.range !== '' ? [args.range] : [];
    const out: Target[] = [];
    for (const item of raw) {
        const ref = parseSheetRef(item);
        if (!ref) return `"${String(item)}" is not a range such as Data!A1:H60 or A1:H60.`;
        const sheet = reader.worksheet(ref.sheet ?? args.sheet);
        if (typeof sheet === 'string') return sheet;
        out.push({ sheet, range: ref.range });
    }
    return out;
}

function fieldsOf(raw: unknown): Set<string> {
    return new Set(Array.isArray(raw) ? raw.filter((f): f is string => typeof f === 'string') : []);
}

class Page {
    readonly lines: string[] = [];
    chars = 0;
    rows = 0;
    pending = false;
    readonly maxRows: number;
    readonly maxChars: number;

    constructor(limits: { maxRows: number; maxChars: number }) {
        this.maxRows = limits.maxRows;
        this.maxChars = limits.maxChars;
    }

    /** Rows the next scan may keep (one more than fit, to know where to go on); 0 = any. */
    get room(): number {
        return this.maxRows > 0 ? this.maxRows - this.rows + 1 : 0;
    }

    /** True when `line` no longer fits this page. */
    full(line: string): boolean {
        if (this.maxRows > 0 && this.rows >= this.maxRows) return true;
        return this.maxChars > 0 && this.rows > 0 && this.chars + line.length > this.maxChars * 0.95;
    }

    add(line: string): void {
        if (line.includes('→ ?')) this.pending = true;
        this.lines.push(line);
        this.chars += line.length + 1;
        this.rows += 1;
    }
}

function scanFrom(reader: WorkbookReader, target: Target, top: number, room: number): SheetScan {
    const asked = target.range;
    let kept = 0;
    return scanSheet(reader.draft.text(target.sheet.part), {
        partName: target.sheet.part,
        wantRow: (r) => r >= top && (!asked || r <= asked.bottom) && (room === 0 || (kept += 1) <= room),
    });
}

/** The block of one target from `fromRow`; the row to continue at when the page filled, else null. */
function block(reader: WorkbookReader, target: Target, fromRow: number, page: Page, withFormat: boolean): number | null {
    const asked = target.range;
    const scan = scanFrom(reader, target, Math.max(asked?.top ?? 1, fromRow), page.room);
    const data = withFormat ? scan.used : scan.data;
    if (!data) {
        page.lines.push(`${sheetRef(target.sheet.name, asked)}: empty`);
        return null;
    }
    const range = asked ? usedPart(asked, data) : data;
    const env = reader.envOf(scan);
    const legend = withFormat ? new StyleLegend(reader.looks) : null;
    const hidden = hiddenColumnsIn(range, hiddenColumnSet(scan));
    page.lines.push(`${sheetRef(target.sheet.name, range)}${fromRow > range.top ? ` from row ${fromRow}` : ''}${hidden ? ` (hidden columns ${hidden})` : ''}`);
    const keptRows = [...scan.rows.keys()].filter((r) => r >= range.top && r <= range.bottom).sort((a, b) => a - b);
    let next: number | null = null;
    for (const r of keptRows) {
        const line = rowLine(scan.rows.get(r) as RowInfo, range, env, { legend, formatted: withFormat });
        if (!line) continue;
        if (page.full(line)) {
            next = r;
            break;
        }
        page.add(line);
    }
    const styles = legend?.line();
    if (styles) page.lines.push(styles);
    return next ?? rowAfterKept(scan.rowIndex, keptRows[keptRows.length - 1], range);
}

/** The first row with data after the last kept one that is still in the range (the scan kept no more), or null. */
function rowAfterKept(index: ReadonlyArray<{ r: number; hasData: boolean }>, last: number | undefined, range: CellRange): number | null {
    if (last === undefined) return null;
    const next = index.find((row) => row.r > last && row.hasData);
    return next && next.r <= range.bottom ? next.r : null;
}

function cursorOf(raw: unknown): { block: number; row: number } {
    const [b = '0', r = '1'] = String(raw ?? '').split(':');
    const block = Number(b);
    const row = Number(r);
    return { block: Number.isInteger(block) && block >= 0 ? block : 0, row: Number.isInteger(row) && row >= 1 ? row : 1 };
}

/** The cells view of a workbook. */
export function cellsText(reader: WorkbookReader, args: CellsTextArgs, limits: { maxRows: number; maxChars: number }): CellsTextResult {
    const targets = targetsOf(reader, args);
    if (typeof targets === 'string') return { view: 'cells', text: '', error: targets };
    if (!targets.length) return { view: 'cells', text: workbookSummary(reader, { sheet: args.sheet, maxChars: limits.maxChars }) };
    const page = new Page(limits);
    const withFormat = fieldsOf(args.fields).has('format');
    const start = cursorOf(args.cursor);
    for (let i = start.block; i < targets.length; i += 1) {
        const next = block(reader, targets[i] as Target, i === start.block ? start.row : 1, page, withFormat);
        if (next !== null) {
            if (page.pending) page.lines.push(PENDING_NOTE);
            return { view: 'cells', text: page.lines.join('\n'), nextCursor: `${i}:${next}` };
        }
    }
    if (page.pending) page.lines.push(PENDING_NOTE);
    return { view: 'cells', text: page.lines.join('\n') };
}
