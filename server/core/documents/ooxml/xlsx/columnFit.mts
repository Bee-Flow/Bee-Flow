/**
 * How wide a column's shown values need it to be, for autofit_columns (./autofit.mts) and the check after
 * set_column_width (./dimensions.mts). A workbook stores no "autofit"; Excel measures the fonts when a person
 * double-clicks a column edge. This is an estimate from the displayed values (number formats applied,
 * ./displayValue.mts): narrow and wide letters weighted, the font size and bold taken into account. Wrapped and
 * merged cells are left out (they do not widen a column) and counted per column. Every row is read once.
 *
 *   measureColumns(ctx, part, span, merges)   per column the width its longest shown value needs, with that value
 *                                             and its row; per column how many cells were left out and why
 *   cutColumns(measure, widthOf)              the columns whose longest value needs more than their width
 *   cutIssue(sheet, cut)                      the issue (kind 'cut') for one such column, on its longest cell
 */
import { columnLetters, inRange, type CellRange } from './cellRef.mts';
import { rawValue } from './cellRead.mts';
import { displayText } from './displayValue.mts';
import type { XlsxEditContext, XlsxIssue } from './editContext.mts';
import { WorkbookReader } from './reader.mts';
import { sheetRef } from './sheetRef.mts';
import type { SheetScan } from './sheetScan.mts';

export const PADDING = 1.2;
const NARROW = new Set([...'iljtfrI!|.,:;\'"()[]{} ']);
const WIDE = new Set([...'mwMW@%&']);
/** A width this much under what a value needs still shows it (the estimate is not exact). */
const TOLERANCE = 0.5;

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

export interface ColumnNeed { width: number; text: string; row: number; number: boolean }
export interface ColumnMeasure {
    needs: Map<number, ColumnNeed>;
    /** Cells left out per column: wrapped text, or part of a merge across columns. */
    skipped: Map<number, { wrapped: number; merged: number }>;
}

function skip(m: ColumnMeasure, col: number, why: 'wrapped' | 'merged'): void {
    const s = m.skipped.get(col) ?? { wrapped: 0, merged: 0 };
    s[why] += 1;
    m.skipped.set(col, s);
}

/** The width each column of `span` needs for its longest shown value, from one pass over every row. */
export function measureColumns(ctx: XlsxEditContext, part: string, span: { from: number; to: number }, merges: readonly CellRange[]): ColumnMeasure {
    const { from, to } = span;
    const reader = new WorkbookReader(ctx.draft, ctx.strings());
    const base = reader.looks.defaultFont.size;
    const out: ColumnMeasure = { needs: new Map(), skipped: new Map() };
    const env = reader.envOf({ shared: new Map() } as unknown as SheetScan);
    ctx.scan(part, {
        wantRow: () => true,
        onRow: (row) => {
            for (const cell of row.cells) {
                if (cell.col < from || cell.col > to || !cell.hasData) continue;
                const look = reader.looks.of(cell.style);
                if (look.wrap) { skip(out, cell.col, 'wrapped'); continue; }
                if (merges.some((m) => inRange(m, row.r, cell.col) && m.left !== m.right)) { skip(out, cell.col, 'merged'); continue; }
                const value = rawValue(cell, env);
                const text = displayText(value, look, reader.wb.date1904);
                if (!text) continue;
                const scale = ((look.size ?? base) / base) * (look.bold ? 1.08 : 1);
                const width = textWidth(text, scale) + PADDING + (look.indent ?? 0) * 3;
                if (width > (out.needs.get(cell.col)?.width ?? 0)) out.needs.set(cell.col, { width, text, row: row.r, number: typeof value === 'number' });
            }
        },
    });
    return out;
}

/** The columns whose longest shown value needs more than the width they have. */
export function cutColumns(measure: ColumnMeasure, widthOf: (col: number) => number | null): Array<{ col: number; need: ColumnNeed; width: number }> {
    const out: Array<{ col: number; need: ColumnNeed; width: number }> = [];
    for (const [col, need] of measure.needs) {
        const width = widthOf(col);
        if (width !== null && need.width > width + TOLERANCE) out.push({ col, need, width });
    }
    return out.sort((a, b) => a.col - b.col);
}

const quoted = (text: string): string => (text.length > 40 ? `"${text.slice(0, 39)}…"` : `"${text}"`);
const round = (n: number): number => Math.round(n * 10) / 10;

/** The issue for a column whose longest value does not fit its width. */
export function cutIssue(sheet: string, cut: { col: number; need: ColumnNeed; width: number }): XlsxIssue {
    const { col, need, width } = cut;
    const letters = columnLetters(col);
    const shows = need.number ? 'shows as ####' : 'is cut off';
    return {
        ref: sheetRef(sheet, { top: need.row, left: col, bottom: need.row, right: col }),
        kind: 'cut',
        detail: `column ${letters} is ${round(width)} wide; ${quoted(need.text)} (${letters}${need.row}) needs about ${round(need.width)}, so it ${shows}.`,
    };
}
