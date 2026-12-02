/**
 * autofit_columns { sheet, columns?: "A:D" }: each column (default every column with data)
 * as wide as its widest shown value. A workbook stores no "autofit"; Excel measures the fonts
 * when a person double-clicks a column edge. This is an estimate from the displayed values
 * (number formats applied, ./displayValue.mts): narrow and wide letters weighted, the font
 * size and bold taken into account, wrapped and merged cells left out, between 2 and 80
 * characters. Every row is read once, a row at a time.
 */
import { columnIndex, columnLetters, inRange, MAX_COL, MAX_ROW, type CellRange } from './cellRef.mts';
import { rawValue } from './cellRead.mts';
import { columnWidthsSplices } from './dimensions.mts';
import { displayText } from './displayValue.mts';
import { XlsxArgError, XlsxRefusal, type OpOutcome, type XlsxEditContext } from './editContext.mts';
import { WorkbookReader } from './reader.mts';
import { mergedRanges } from './sheetFacts.mts';
import { sheetHead } from './sheetHead.mts';
import { sheetRef } from './sheetRef.mts';
import type { SheetScan } from './sheetScan.mts';

const MIN_WIDTH = 2;
const MAX_WIDTH = 80;
const PADDING = 1.2;
const NARROW = new Set([...'iljtfrI!|.,:;\'"()[]{} ']);
const WIDE = new Set([...'mwMW@%&']);

/** The width of a text in characters of the default font's digit width. */
export function textWidth(text: string, scale: number): number {
    let longest = 0;
    for (const line of text.split('\n')) {
        let w = 0;
        for (const ch of line) {
            if (NARROW.has(ch)) w += 0.55;
            else if (WIDE.has(ch)) w += 1.35;
            else if (ch >= 'A' && ch <= 'Z') w += 1.15;
            else if (ch.charCodeAt(0) > 0x2e7f) w += 1.8;
            else w += 1;
        }
        longest = Math.max(longest, w);
    }
    return longest * scale;
}

function columnsOf(raw: unknown): { from: number; to: number } | null {
    if (raw === undefined || raw === null || raw === '') return null;
    const [a = '', b = a] = String(raw).trim().split(':');
    const strip = (s: string): string => (s.trim().startsWith('$') ? s.trim().slice(1) : s.trim());
    const from = columnIndex(strip(a));
    const to = columnIndex(strip(b));
    if (!from || !to) throw new XlsxArgError(`"${String(raw)}" is not a column or a range of columns such as "A:D".`);
    return { from: Math.min(from, to), to: Math.max(from, to) };
}

/** The estimated width per column of [from, to], from one pass over every row. */
function measure(ctx: XlsxEditContext, part: string, span: { from: number; to: number }, merges: readonly CellRange[]): Map<number, number> {
    const { from, to } = span;
    const reader = new WorkbookReader(ctx.draft, ctx.strings());
    const base = reader.looks.defaultFont.size;
    const widths = new Map<number, number>();
    const env = reader.envOf({ shared: new Map() } as unknown as SheetScan);
    ctx.scan(part, {
        wantRow: () => true,
        onRow: (row) => {
            for (const cell of row.cells) {
                if (cell.col < from || cell.col > to || !cell.hasData) continue;
                const look = reader.looks.of(cell.style);
                if (look.wrap || merges.some((m) => inRange(m, row.r, cell.col) && m.left !== m.right)) continue;
                const text = displayText(rawValue(cell, env), look, reader.wb.date1904);
                if (!text) continue;
                const scale = ((look.size ?? base) / base) * (look.bold ? 1.08 : 1);
                const w = textWidth(text, scale) + PADDING + (look.indent ?? 0) * 3;
                if (w > (widths.get(cell.col) ?? 0)) widths.set(cell.col, w);
            }
        },
    });
    return widths;
}

export function autofitColumns(ctx: XlsxEditContext, args: Record<string, unknown>): OpOutcome {
    const entry = ctx.sheet(args.sheet);
    const head = sheetHead(ctx.draft.text(entry.part), entry.part);
    const first = head.asScan();
    const span = columnsOf(args.columns) ?? { from: 1, to: MAX_COL };
    const widths = measure(ctx, entry.part, span, mergedRanges(first));
    if (!widths.size && args.columns === undefined) throw new XlsxRefusal(`"${entry.name}" has no data to fit columns to.`);
    const spans = [...widths].sort((a, b) => a[0] - b[0]).map(([col, w]) => ({ from: col, to: col, width: Math.round(Math.min(MAX_WIDTH, Math.max(MIN_WIDTH, w)) * 100) / 100 }));
    if (!spans.length) throw new XlsxRefusal(`Columns ${columnLetters(span.from)}:${columnLetters(span.to)} of "${entry.name}" hold no values to fit to.`);
    ctx.draft.splice(entry.part, head.toFull(columnWidthsSplices(first, spans)));
    const label = `${columnLetters(spans[0]?.from ?? span.from)}:${columnLetters(spans[spans.length - 1]?.to ?? span.to)}`;
    const ref = sheetRef(entry.name, { top: 1, left: spans[0]?.from ?? span.from, bottom: MAX_ROW, right: spans[spans.length - 1]?.to ?? span.to });
    return {
        summary: `Fitted the width of ${spans.length} column${spans.length === 1 ? '' : 's'} (${label}) on "${entry.name}" to their values.`,
        refs: [ref], show: 'sheet', after: [`${ref} widths ${spans.map((s) => `${columnLetters(s.from)}=${s.width}`).join(' ')}`.slice(0, 300)],
    };
}
