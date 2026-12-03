/**
 * set_column_width { sheet, columns: "B" | "B:D", width }   width in characters (Excel's unit), 0 < width <= 255
 * set_row_height   { sheet, rows: "2" | "2:5", height }     height in points, 0 < height <= 409
 *
 * Columns: the <col> entries that cover the asked columns are split where needed;
 * the asked part gets the width (customWidth) and keeps every other property (style,
 * hidden, outline level). A column whose longest shown value needs more than the new
 * width comes back as an issue of kind 'cut' (./columnFit.mts). Rows: an existing row gets ht and customHeight; a missing
 * row is added empty with them.
 */
import { columnIndex, columnLetters, MAX_COL, MAX_ROW } from './cellRef.mts';
import { cutColumns, cutIssue, measureColumns } from './columnFit.mts';
import { sheetRef } from './sheetRef.mts';
import { XlsxRefusal, type OpOutcome, type XlsxEditContext } from './editContext.mts';
import { mergedRanges, prefixOf } from './sheetFacts.mts';
import type { SheetScan } from './sheetScan.mts';
import { planRows, type RowPlan } from './sheetWriter.mts';
import { insertInOrder, WORKSHEET_ORDER } from './xmlOrder.mts';
import { attributeValue, childElements, escapeAttribute, firstChild, replaceInner, setAttribute, type Splice, type XmlElement } from '../xmlSpans.mts';

function readSpan(text: unknown, read: (part: string) => number, what: string): { from: number; to: number } {
    if (typeof text !== 'string' && typeof text !== 'number') throw new XlsxRefusal(`Say which ${what} to change.`);
    const [a = '', b = a] = String(text).trim().split(':');
    const from = read(a.trim());
    const to = read(b.trim());
    if (!from || !to) throw new XlsxRefusal(`"${text}" is not a ${what} or a range of ${what}s; write ${what === 'column' ? '"C", "B:D" or "Data!B:D"' : '"2", "2:5" or "Data!2:5"'}.`);
    return { from: Math.min(from, to), to: Math.max(from, to) };
}

function readSize(value: unknown, max: number, what: string): number {
    if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0 || value > max) throw new XlsxRefusal(`The ${what} must be a number above 0 and at most ${max}.`);
    return value;
}

interface ColEntry {
    min: number;
    max: number;
    /** Attributes other than min and max, as name/value pairs in their order. */
    attrs: Array<[string, string]>;
}

function colXml(p: string, e: ColEntry): string {
    const rest = e.attrs.map(([k, v]) => ` ${k}="${escapeAttribute(v)}"`).join('');
    return `<${p}col min="${e.min}" max="${e.max}"${rest}/>`;
}

function withWidth(attrs: Array<[string, string]>, width: number): Array<[string, string]> {
    const kept = attrs.filter(([k]) => k !== 'width' && k !== 'customWidth' && k !== 'bestFit');
    return [['width', String(width)], ...kept, ['customWidth', '1']];
}

/** The new <col> list: entries split around [from, to], which gets `width`; gaps filled. */
function newCols(existing: ColEntry[], from: number, to: number, width: number): ColEntry[] {
    const out: ColEntry[] = [];
    let cursor = from;
    for (const e of [...existing].sort((a, b) => a.min - b.min)) {
        if (e.max < from || e.min > to) {
            out.push(e);
            continue;
        }
        if (e.min < from) out.push({ ...e, max: from - 1 });
        if (cursor < e.min) out.push({ min: cursor, max: e.min - 1, attrs: withWidth([], width) });
        out.push({ min: Math.max(e.min, from), max: Math.min(e.max, to), attrs: withWidth(e.attrs, width) });
        cursor = Math.min(e.max, to) + 1;
        if (e.max > to) out.push({ ...e, min: to + 1 });
    }
    if (cursor <= to) out.push({ min: cursor, max: to, attrs: withWidth([], width) });
    return out.sort((a, b) => a.min - b.min);
}

/** Splices that give columns [from, to] of the scanned sheet the width. */
export function columnWidthSplices(scan: SheetScan, from: number, to: number, width: number): Splice[] {
    return columnWidthsSplices(scan, [{ from, to, width }]);
}

/** Splices that give each span of columns of the scanned sheet its width, in one rewrite of <cols>. */
export function columnWidthsSplices(scan: SheetScan, spans: ReadonlyArray<{ from: number; to: number; width: number }>): Splice[] {
    if (!spans.length) return [];
    const p = prefixOf(scan);
    const cols = firstChild(scan.root, 'cols');
    let entries: ColEntry[] = (cols ? childElements(cols, 'col') : []).map((el: XmlElement) => ({
        min: Number(attributeValue(el, 'min')),
        max: Number(attributeValue(el, 'max')),
        attrs: el.attributes.filter((a) => a.name !== 'min' && a.name !== 'max').map((a) => [a.name, a.value] as [string, string]),
    }));
    for (const s of spans) entries = newCols(entries, s.from, s.to, s.width);
    const xml = entries.map((e) => colXml(p, e)).join('');
    if (cols) return [replaceInner(scan.source, cols, xml)];
    return [insertInOrder(scan.source, scan.root, 'cols', `<${p}cols>${xml}</${p}cols>`, WORKSHEET_ORDER)];
}

/** The width set on column `col`, or null when it has none of its own. */
export function columnWidth(scan: SheetScan, col: number): number | null {
    const cols = firstChild(scan.root, 'cols');
    const el = cols ? childElements(cols, 'col').find((c) => Number(attributeValue(c, 'min')) <= col && Number(attributeValue(c, 'max')) >= col) : undefined;
    const width = el ? attributeValue(el, 'width') : undefined;
    return width === undefined ? null : Number(width);
}

export function setColumnWidth(ctx: XlsxEditContext, args: Record<string, unknown>): OpOutcome {
    const entry = ctx.sheet(args.sheet);
    const { from, to } = readSpan(args.columns, (s) => columnIndex(s.startsWith('$') ? s.slice(1) : s), 'column');
    const width = readSize(args.width, 255, 'width');
    const scan = ctx.scan(entry.part, { shallow: true });
    ctx.draft.splice(entry.part, columnWidthSplices(scan, from, to, width));
    const label = from === to ? columnLetters(from) : `${columnLetters(from)}:${columnLetters(to)}`;
    const issues = cutColumns(measureColumns(ctx, entry.part, { from, to }, mergedRanges(scan)), () => width).map((cut) => cutIssue(entry.name, cut));
    const fits = issues.length ? '' : '; every value fits';
    return { summary: `Set the width of column${from === to ? '' : 's'} ${label} on "${entry.name}" to ${width}${fits}.`, refs: [sheetRef(entry.name, { top: 1, left: from, bottom: MAX_ROW, right: to })], show: 'sheet', after: [], issues };
}

function readRow(text: string): number {
    const n = Number(text);
    return Number.isInteger(n) && n >= 1 && n <= MAX_ROW ? n : 0;
}

export function setRowHeight(ctx: XlsxEditContext, args: Record<string, unknown>): OpOutcome {
    const entry = ctx.sheet(args.sheet);
    const { from, to } = readSpan(args.rows, readRow, 'row');
    const height = readSize(args.height, 409, 'height');
    const scan = ctx.scan(entry.part, { wantRow: (r) => r >= from && r <= to, shallow: true });
    const splices: Splice[] = [];
    const plan = new Map<number, RowPlan>();
    for (let r = from; r <= to; r += 1) {
        const row = scan.rows.get(r);
        if (!row) {
            plan.set(r, { cells: new Map(), newRowAttributes: ` ht="${height}" customHeight="1"` });
            continue;
        }
        splices.push(setAttribute(scan.source, row.el, 'ht', String(height)));
        if (attributeValue(row.el, 'customHeight') !== '1') splices.push(setAttribute(scan.source, row.el, 'customHeight', '1'));
    }
    ctx.draft.splice(entry.part, [...splices, ...planRows(scan, plan, prefixOf(scan))]);
    return { summary: `Set the height of row${from === to ? '' : 's'} ${from === to ? from : `${from}:${to}`} on "${entry.name}" to ${height}.`, refs: [sheetRef(entry.name, { top: from, left: 1, bottom: to, right: MAX_COL })], show: 'sheet', after: [] };
}
