/**
 * What a person selected in the grid of a workbook, as the compact block the model reads in
 * the turn (no inspect needed), and the 'xlsx.selection' worker job around it.
 *
 *   describeSelection(reader, refs, { file? })   the block for refs such as "Data!B2:D6",
 *                                                "Data!C:C", "Data!3:5" or "Data"
 *   run(pkg, { refs, file? }) -> { result: { text, known, unknown, roles } }   (as pptx.selection)
 *
 * Per ref: its size, the table it lies in, the header above it, its rows as lines with each
 * cell's look as a key (./cellLines.mts; large ranges sampled: the first rows and the last),
 * and one legend line; at the end how to edit it. A whole sheet gets that sheet's summary.
 */
import { rangeName, rangesOverlap, type CellRange } from './cellRef.mts';
import { rowLine, StyleLegend, clip, PENDING_NOTE } from './cellLines.mts';
import { cellText } from './cellRead.mts';
import { XlsxDraft } from './draft.mts';
import type { OoxmlPackage } from '../package.mts';
import { WorkbookReader, type Worksheet } from './reader.mts';
import { kindOf, parseSheetRef, sheetRef, usedPart } from './sheetRef.mts';
import { scanSheet, type RowInfo, type SheetScan } from './sheetScan.mts';
import { headerRowOf, sheetTables, type TableInfo } from './tables.mts';
import { headerColumnOf } from './selectionColumns.mts';
import { workbookSummary } from './workbookSummary.mts';

/** Rows shown in full; a larger range shows HEAD rows, a gap line and TAIL rows. */
const FULL_ROWS = 8;
const HEAD = 5;
const TAIL = 2;
const MAX_CHARS = 4000;

export interface SelectionJobResult {
    text: string;
    known: string[];
    unknown: string[];
    roles: Record<string, string>;
    /** Per selected header cell the column under it (./selectionColumns.mts). */
    columns?: Record<string, string>;
}

interface Resolved { ref: string; sheet: Worksheet; range: CellRange | null }

function shownRows(range: CellRange): number[] {
    const count = range.bottom - range.top + 1;
    if (count <= FULL_ROWS) return Array.from({ length: count }, (_, k) => range.top + k);
    return [...Array.from({ length: HEAD }, (_, k) => range.top + k), ...Array.from({ length: TAIL }, (_, k) => range.bottom - TAIL + 1 + k)];
}

/** The header row above the range: its table's, else a text-only first row of the data above it. */
function headerAbove(scan: SheetScan, range: CellRange, table: TableInfo | undefined, reader: WorkbookReader): number | null {
    const tableHeader = table ? headerRowOf(table) : null;
    if (tableHeader !== null) return tableHeader < range.top ? tableHeader : null;
    const top = scan.data?.top;
    if (top === undefined || top >= range.top) return null;
    const cells = scan.rows.get(top)?.cells.filter((c) => c.hasData && c.col >= range.left && c.col <= range.right) ?? [];
    return cells.length && cells.every((c) => ['s', 'inlineStr', 'str'].includes(c.type ?? '')) && cellText(cells[0], reader.envOf(scan)) ? top : null;
}

function sizeText(range: CellRange): string {
    const rows = range.bottom - range.top + 1;
    const cols = range.right - range.left + 1;
    return `${rows} row${rows === 1 ? '' : 's'} × ${cols} column${cols === 1 ? '' : 's'}`;
}

/** The shown rows of the range as lines, with a gap line where rows are left out. */
function sampledLines(scan: SheetScan, range: CellRange, env: ReturnType<WorkbookReader['envOf']>, legend: StyleLegend): string[] {
    const lines: string[] = [];
    let previous = 0;
    for (const r of shownRows(range)) {
        if (previous && r > previous + 1) lines.push(`… ${r - previous - 1} rows …`);
        previous = r;
        const row = scan.rows.get(r);
        const line = row ? rowLine(row, range, env, { legend, formatted: true }) : null;
        if (line) lines.push(line);
    }
    return lines.length ? lines : ['(empty)'];
}

function rangeBlock(reader: WorkbookReader, item: Resolved, legend: StyleLegend): string[] {
    const part = item.sheet.part;
    const first = scanSheet(reader.draft.text(part), { partName: part, wantRow: () => false, shallow: true });
    const range = usedPart(item.range as CellRange, first.used ?? first.data);
    const table = sheetTables(reader.draft, part).find((t) => rangesOverlap(t.ref, range));
    const rows = new Set([...shownRows(range), first.data?.top ?? 0, table?.ref.top ?? 0]);
    const scan = scanSheet(reader.draft.text(part), { partName: part, wantRow: (r) => rows.has(r) });
    const env = reader.envOf(scan);
    const header = headerAbove(scan, range, table, reader);
    const lines = [`${sheetRef(item.sheet.name, range)} (${sizeText(range)})${table ? ` in table ${table.displayName} ${rangeName(table.ref)}` : ''}`];
    const headerLine = header !== null ? rowLine(scan.rows.get(header) as RowInfo, { ...range, top: header, bottom: header }, env) : null;
    if (headerLine) lines.push(`header ${headerLine}`);
    return [...lines, ...sampledLines(scan, range, env, legend)];
}

function resolve(reader: WorkbookReader, refs: readonly string[]): { items: Resolved[]; unknown: string[] } {
    const items: Resolved[] = [];
    const unknown: string[] = [];
    for (const ref of [...new Set(refs)]) {
        const parsed = parseSheetRef(ref);
        const sheet = parsed ? reader.worksheet(parsed.sheet ?? undefined) : null;
        if (!parsed || !sheet || typeof sheet === 'string' || (parsed.sheet === null && reader.wb.sheets.length > 1)) unknown.push(ref);
        else items.push({ ref, sheet, range: parsed.range });
    }
    return { items, unknown };
}

function editHint(items: readonly Resolved[]): string {
    const ranges = items.filter((i) => i.range).map((i) => sheetRef(i.sheet.name, i.range));
    if (!ranges.length) return 'Edit with "sheet" and ranges on it (set_cells, format_range, …).';
    return `Edit with range ${JSON.stringify(ranges[0])}${ranges.length > 1 ? ` (format_range takes refs:${JSON.stringify(ranges)})` : ''}; set_cells {sheet:${JSON.stringify(items[0]?.sheet.name)}, cells:{…}}.`;
}

/** The selection block for `refs`, with which refs named something. */
export function selectionOf(reader: WorkbookReader, refs: readonly string[], file?: string): SelectionJobResult {
    const { items, unknown } = resolve(reader, refs);
    const roles: Record<string, string> = {};
    for (const item of items) roles[item.ref] = item.range ? kindOf(item.range) : 'sheet';
    if (!items.length) return { text: '', known: [], unknown, roles };
    const legend = new StyleLegend(reader.looks);
    const lines = [`Selection (${file ? `${clip(file, 80)}` : 'workbook'}):`];
    const columns: Record<string, string> = {};
    for (const item of items) {
        const column = item.range ? headerColumnOf(reader, item.sheet, item.range) : null;
        if (column) { columns[item.ref] = column.ref; lines.push(column.text); }
        if (item.range) lines.push(...rangeBlock(reader, item, legend));
        else lines.push(...workbookSummary(reader, { sheet: item.sheet.name, maxChars: 1500 }).split('\n').slice(1, -1));
    }
    const styles = legend.line();
    if (styles) lines.push(styles);
    if (lines.some((l) => l.includes('→ ?'))) lines.push(PENDING_NOTE);
    lines.push(editHint(items));
    const text = lines.join('\n');
    return { text: text.length > MAX_CHARS ? `${text.slice(0, MAX_CHARS - 1)}…` : text, known: items.map((i) => i.ref), unknown, roles, ...(Object.keys(columns).length ? { columns } : {}) };
}

/** The block text alone. */
export function describeSelection(reader: WorkbookReader, refs: readonly string[], options: { file?: string } = {}): string {
    return selectionOf(reader, refs, options.file).text;
}

export function run(pkg: OoxmlPackage, args: unknown): { result: SelectionJobResult } {
    const a = (args && typeof args === 'object' ? args : {}) as { refs?: unknown; file?: unknown };
    const refs = Array.isArray(a.refs) ? a.refs.filter((r): r is string => typeof r === 'string') : [];
    if (pkg.format.family !== 'spreadsheet') return { result: { text: '', known: [], unknown: refs, roles: {} } };
    return { result: selectionOf(new WorkbookReader(new XlsxDraft(pkg)), refs, typeof a.file === 'string' ? a.file : undefined) };
}
