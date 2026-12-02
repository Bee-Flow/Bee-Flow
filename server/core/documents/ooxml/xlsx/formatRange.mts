/**
 * format_range { sheet, range, bold?, italic?, underline?, fontColor?, fill?, numberFormat?,
 *                horizontal?, vertical?, wrap?, border?: { style, color?, sides? } }
 *
 * Every cell of the range gets a cell format derived from its own (./styleDerive.mts):
 * only the asked properties change. An existing cell keeps its value and only its
 * s attribute changes; an empty position gets an empty cell carrying the format. A
 * whole-column or whole-row range is limited to the part of the sheet in use.
 */
import { cellName, MAX_COL, MAX_ROW, parseRange, rangeName, type CellRange } from './cellRef.mts';
import { XlsxRefusal, type OpOutcome, type XlsxEditContext } from './editContext.mts';
import { emptyCellStyle, isSheetProtected, prefixOf } from './sheetFacts.mts';
import type { RowInfo, SheetScan } from './sheetScan.mts';
import { planRows, rowSplices, type RowPlan } from './sheetWriter.mts';
import { deriveXf, validateFormat, type BorderSide, type FormatSpec } from './styleDerive.mts';
import type { StylesBook } from './styles.mts';
import { setAttribute, type Splice, type XmlElement } from '../xmlSpans.mts';

const PROPERTIES = ['bold', 'italic', 'underline', 'fontColor', 'fill', 'numberFormat', 'horizontal', 'vertical', 'wrap', 'border'] as const;

function readSpec(args: Record<string, unknown>): FormatSpec {
    const spec: Record<string, unknown> = {};
    for (const key of PROPERTIES) if (args[key] !== undefined) spec[key] = args[key];
    if (!Object.keys(spec).length) throw new XlsxRefusal(`format_range needs at least one of: ${PROPERTIES.join(', ')}.`);
    for (const key of ['bold', 'italic', 'underline', 'wrap'] as const) {
        if (spec[key] !== undefined && typeof spec[key] !== 'boolean') throw new XlsxRefusal(`"${key}" must be true or false.`);
    }
    const problem = validateFormat(spec as FormatSpec);
    if (problem) throw new XlsxRefusal(problem);
    return spec as FormatSpec;
}

/** The range to work on: whole columns or rows limited to the used part of the sheet. */
function effectiveRange(asked: CellRange, scan: SheetScan): CellRange | null {
    if (asked.bottom !== MAX_ROW && asked.right !== MAX_COL) return asked;
    const used = scan.used;
    if (!used) return null;
    const range = { top: asked.top, left: asked.left, bottom: Math.min(asked.bottom, used.bottom), right: Math.min(asked.right, used.right) };
    return range.top <= range.bottom && range.left <= range.right ? range : null;
}

function sidesFor(spec: FormatSpec, range: CellRange, row: number, col: number): BorderSide[] {
    const sides = spec.border?.sides ?? 'all';
    if (sides === 'all') return ['left', 'right', 'top', 'bottom'];
    if (Array.isArray(sides)) return sides;
    const out: BorderSide[] = [];
    if (col === range.left) out.push('left');
    if (col === range.right) out.push('right');
    if (row === range.top) out.push('top');
    if (row === range.bottom) out.push('bottom');
    return out;
}

class Formatter {
    readonly cache = new Map<string, number>();
    readonly book: StylesBook;
    readonly spec: FormatSpec;
    readonly range: CellRange;

    constructor(book: StylesBook, spec: FormatSpec, range: CellRange) {
        this.book = book;
        this.spec = spec;
        this.range = range;
    }

    styleFor(base: number | null, row: number, col: number): number {
        const sides = this.spec.border ? sidesFor(this.spec, this.range, row, col) : [];
        const key = `${base ?? 0}|${sides.join(',')}`;
        let next = this.cache.get(key);
        if (next === undefined) this.cache.set(key, (next = deriveXf(this.book, base ?? 0, this.spec, sides)));
        return next;
    }
}

/** Formats the range row by row while the sheet is streamed (one row held at a time). */
class RowFormatter {
    readonly splices: Splice[] = [];
    readonly seen = new Set<number>();
    error: unknown = null;
    readonly formatter: Formatter;
    readonly range: CellRange;
    readonly source: string;

    constructor(formatter: Formatter, source: string) {
        this.formatter = formatter;
        this.range = formatter.range;
        this.source = source;
    }

    /** The empty cells to add to a row (column -> XML) for the positions it has no cell at. */
    newCells(row: RowInfo | undefined, r: number, root: XmlElement, prefix: string): Map<number, string> {
        const cells = new Map<number, string>();
        for (let col = this.range.left; col <= this.range.right; col += 1) {
            if (row?.cells.some((c) => c.col === col)) continue;
            cells.set(col, `<${prefix}c r="${cellName(r, col)}" s="${this.formatter.styleFor(emptyCellStyle(root, row, col), r, col)}"/>`);
        }
        return cells;
    }

    row(row: RowInfo, root: XmlElement): void {
        if (row.r < this.range.top || row.r > this.range.bottom) return;
        this.seen.add(row.r);
        try {
            for (const cell of row.cells) {
                if (cell.col < this.range.left || cell.col > this.range.right) continue;
                const next = this.formatter.styleFor(cell.style, row.r, cell.col);
                if (next !== (cell.style ?? 0)) this.splices.push(setAttribute(this.source, cell.el, 's', String(next)));
            }
            const cells = this.newCells(row, row.r, root, row.el.prefix ? `${row.el.prefix}:` : '');
            if (cells.size) this.splices.push(...rowSplices(this.source, row, cells));
        } catch (err) {
            this.error ??= err;
        }
    }

    missing(scan: SheetScan): Map<number, RowPlan> {
        const plan = new Map<number, RowPlan>();
        for (let r = this.range.top; r <= this.range.bottom; r += 1) {
            if (!this.seen.has(r)) plan.set(r, { cells: this.newCells(undefined, r, scan.root, prefixOf(scan)) });
        }
        return plan;
    }
}

/** The range to format: a whole-column or whole-row range needs a first pass to find the used part. */
function rangeToFormat(ctx: XlsxEditContext, part: string, asked: CellRange, sheet: string, text: string): CellRange {
    const whole = asked.bottom === MAX_ROW || asked.right === MAX_COL;
    const range = whole ? effectiveRange(asked, ctx.scan(part, { shallow: true })) : asked;
    if (!range) throw new XlsxRefusal(`"${sheet}" has nothing in ${text} to format.`);
    return range;
}

export function formatRange(ctx: XlsxEditContext, args: Record<string, unknown>): OpOutcome {
    const entry = ctx.sheet(args.sheet);
    const asked = typeof args.range === 'string' ? parseRange(args.range) : null;
    if (!asked) throw new XlsxRefusal('format_range needs "range", such as A1:D10.');
    const spec = readSpec(args);
    const range = rangeToFormat(ctx, entry.part, asked, entry.name, args.range as string);
    const rows = new RowFormatter(new Formatter(ctx.requireStyles(), spec, range), ctx.draft.text(entry.part));
    const scan = ctx.scan(entry.part, { wantRow: (r) => r >= range.top && r <= range.bottom, shallow: true, onRow: (row, root) => rows.row(row, root) });
    if (rows.error) throw rows.error;
    if (isSheetProtected(scan) && !ctx.acknowledged.has('protected_sheet')) throw new XlsxRefusal(`"${entry.name}" is protected. Ask the person to confirm the change to the protected sheet first.`);
    ctx.draft.splice(entry.part, [...rows.splices, ...planRows(scan, rows.missing(scan), prefixOf(scan), range)]);
    const what = PROPERTIES.filter((k) => args[k] !== undefined).join(', ');
    return { summary: `Formatted ${rangeName(range)} on "${entry.name}" (${what}).` };
}
