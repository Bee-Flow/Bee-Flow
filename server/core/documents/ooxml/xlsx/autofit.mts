/**
 * autofit_columns { sheet, columns?: "A:D" }: each column (default every column with data)
 * as wide as its widest shown value (the estimate of ./columnFit.mts), between 2 and 80
 * characters. What it set comes back as facts: the width per column, a column whose longest
 * value needs more than the most it sets (still cut off, an issue of kind 'cut'), and the
 * columns it left alone because all their cells wrap or are merged.
 */
import { columnIndex, columnLetters, MAX_COL, MAX_ROW } from './cellRef.mts';
import { cutColumns, cutIssue, measureColumns, type ColumnMeasure } from './columnFit.mts';
import { columnWidthsSplices } from './dimensions.mts';
import { XlsxArgError, XlsxRefusal, type OpOutcome, type XlsxEditContext } from './editContext.mts';
import { mergedRanges } from './sheetFacts.mts';
import { sheetHead } from './sheetHead.mts';
import { sheetRef } from './sheetRef.mts';

const MIN_WIDTH = 2;
const MAX_WIDTH = 80;

export { textWidth } from './columnFit.mts';

function columnsOf(raw: unknown): { from: number; to: number } | null {
    if (raw === undefined || raw === null || raw === '') return null;
    const [a = '', b = a] = String(raw).trim().split(':');
    const strip = (s: string): string => (s.trim().startsWith('$') ? s.trim().slice(1) : s.trim());
    const from = columnIndex(strip(a));
    const to = columnIndex(strip(b));
    if (!from || !to) throw new XlsxArgError(`"${String(raw)}" is not a column or a range of columns such as "A:D" or "Data!A:D".`);
    return { from: Math.min(from, to), to: Math.max(from, to) };
}

/** The columns autofit left alone: every cell of theirs wraps or is merged. */
function leftAlone(measure: ColumnMeasure, sheet: string): string[] {
    const out: string[] = [];
    for (const [col, s] of measure.skipped) {
        if (measure.needs.has(col)) continue;
        out.push(`autofit left column ${columnLetters(col)} of "${sheet}" as it was: its ${s.wrapped ? 'cells wrap' : 'cells are merged'}.`);
    }
    return out;
}

export function autofitColumns(ctx: XlsxEditContext, args: Record<string, unknown>): OpOutcome {
    const entry = ctx.sheet(args.sheet);
    const head = sheetHead(ctx.draft.text(entry.part), entry.part);
    const first = head.asScan();
    const span = columnsOf(args.columns) ?? { from: 1, to: MAX_COL };
    const measure = measureColumns(ctx, entry.part, span, mergedRanges(first));
    if (!measure.needs.size && args.columns === undefined) throw new XlsxRefusal(`"${entry.name}" has no data to fit columns to.`);
    const spans = [...measure.needs].sort((a, b) => a[0] - b[0]).map(([col, need]) => ({ from: col, to: col, width: Math.round(Math.min(MAX_WIDTH, Math.max(MIN_WIDTH, need.width)) * 100) / 100 }));
    if (!spans.length) throw new XlsxRefusal(`Columns ${columnLetters(span.from)}:${columnLetters(span.to)} of "${entry.name}" hold no values to fit to.`);
    ctx.draft.splice(entry.part, head.toFull(columnWidthsSplices(first, spans)));
    const set = new Map(spans.map((s) => [s.from, s.width]));
    const issues = cutColumns(measure, (col) => set.get(col) ?? null).map((cut) => cutIssue(entry.name, cut));
    const label = `${columnLetters(spans[0]?.from ?? span.from)}:${columnLetters(spans[spans.length - 1]?.to ?? span.to)}`;
    const ref = sheetRef(entry.name, { top: 1, left: spans[0]?.from ?? span.from, bottom: MAX_ROW, right: spans[spans.length - 1]?.to ?? span.to });
    return {
        summary: `Fitted the width of ${spans.length} column${spans.length === 1 ? '' : 's'} (${label}) on "${entry.name}" to their values${issues.length ? `; ${issues.length} still too narrow` : ''}.`,
        refs: [ref], show: 'sheet', after: [`${ref} widths ${spans.map((s) => `${columnLetters(s.from)}=${s.width}`).join(' ')}`.slice(0, 300)],
        warnings: leftAlone(measure, entry.name), issues,
    };
}
