/**
 * What a new chart (./chart.mts) reads from the workbook's own cells, in the shape the chart writer takes
 * (core/documents/office/xlsxCharts.js chartSpaceXml): per series its name, its reference and its values, and
 * the labels (a scatter chart: the x values) with their reference.
 *
 * The range holds the header row too, as Excel's own Insert Chart takes it. With seriesIn "columns" (the
 * default) its first row names the series and, when it has two or more columns, its first column holds the
 * labels; every other column is a series. With "rows" the same turned a quarter: the first column names the
 * series, the first row holds the labels. Whole columns ("A:D") are limited to the sheet's data, and any range
 * is cut to the cells that hold data, so a range drawn too long adds no empty points.
 *
 * The values are cached in the chart part, so a viewer that does not recalculate still shows it: a stored
 * value, or for a formula without one (a workbook written by a program that does not compute) the result of
 * the product's formula engine (./formulaEval.mts); a cell neither gives stays empty in the cache.
 */
import { rawValue, type RawValue, type ReadEnv } from './cellRead.mts';
import { columnLetters, type CellRange } from './cellRef.mts';
import { displayText } from './displayValue.mts';
import { XlsxArgError, XlsxRefusal, type XlsxEditContext } from './editContext.mts';
import { FormulaModel, type EvalValue } from './formulaEval.mts';
import { WorkbookReader } from './reader.mts';
import type { CellInfo } from './sheetScan.mts';
import { sheetRef, usedPart } from './sheetRef.mts';
import { firstChild } from '../xmlSpans.mts';

export interface ChartSeries { name: string; nameRef: string | null; values: Array<number | null>; ref: string }
export interface ChartData { rows: number; labels: string[] | null; xs: Array<number | null> | null; catRef: string | null; series: ChartSeries[] }

/** The worksheet a chart reads and the range as given (header row included). */
export interface ChartSource { name: string; part: string; range: CellRange; byRows: boolean }

/**
 * The range as lines (columns, or rows with seriesIn "rows"): the line across them that names the series
 * (`header`, a row or a column number), the line of labels, the series lines, and the points along each line.
 */
interface Layout { header: number; labels: number | null; series: number[]; points: number[] }

const span = (from: number, to: number): number[] => Array.from({ length: Math.max(0, to - from + 1) }, (_, i) => from + i);

/** "'Data'!$B$2:$B$9" (one cell: "'Data'!$B$2"), as Excel writes a chart's references. */
function absoluteRef(sheet: string, r0: number, c0: number, r1: number, c1: number): string {
    const a = `$${columnLetters(c0)}$${r0}`;
    const b = `$${columnLetters(c1)}$${r1}`;
    return `'${sheet.split("'").join("''")}'!${a === b ? a : `${a}:${b}`}`;
}

/** The range cut to the cells holding data (never above or left of where it starts). */
function cutToData(range: CellRange, data: CellRange | null): CellRange | null {
    if (!data) return null;
    const out = { ...range, bottom: Math.min(range.bottom, data.bottom), right: Math.min(range.right, data.right) };
    return out.bottom >= out.top && out.right >= out.left ? out : null;
}

function layoutOf(range: CellRange, byRows: boolean): Layout {
    const [lineFrom, lineTo, pointFrom, pointTo] = byRows ? [range.top, range.bottom, range.left, range.right] : [range.left, range.right, range.top, range.bottom];
    const labels = lineTo > lineFrom ? lineFrom : null;
    return { header: pointFrom, labels, series: span(labels === null ? lineFrom : lineFrom + 1, lineTo), points: span(pointFrom + 1, pointTo) };
}

/** Reads the cells of the rows of one range as numbers and as shown text. */
class SheetCells {
    /** Where the sheet holds data, all of it. */
    readonly data: CellRange | null;
    readonly #cells = new Map<string, CellInfo>();
    readonly #env: ReadEnv;
    readonly #reader: WorkbookReader;
    readonly #part: string;
    #model: FormulaModel | null = null;

    constructor(ctx: XlsxEditContext, part: string, range: CellRange) {
        const scan = ctx.scan(part, { wantRow: (r) => r >= range.top && r <= range.bottom });
        for (const row of scan.rows.values()) for (const cell of row.cells) this.#cells.set(`${cell.row}:${cell.col}`, cell);
        this.data = scan.data;
        this.#reader = new WorkbookReader(ctx.draft, ctx.strings());
        this.#env = this.#reader.envOf(scan);
        this.#part = part;
    }

    /** The cell's value: its own or stored one, else what its formula computes to. */
    #raw(row: number, col: number): { raw: RawValue; style: number | null } | null {
        const cell = this.#cells.get(`${row}:${col}`);
        if (!cell) return null;
        const raw = rawValue(cell, this.#env);
        if (raw.kind !== 'empty' || !firstChild(cell.el, 'f')) return { raw, style: cell.style };
        this.#model ??= new FormulaModel(this.#reader);
        const computed: EvalValue | null | undefined = this.#model.results(this.#part)?.get(`${row}:${col}`);
        return { raw: computed ? { kind: computed.kind, value: computed.value } : raw, style: cell.style };
    }

    number(row: number, col: number): number | null {
        const got = this.#raw(row, col)?.raw;
        return got?.kind === 'number' && typeof got.value === 'number' && Number.isFinite(got.value) ? got.value : null;
    }

    text(row: number, col: number): string {
        const got = this.#raw(row, col);
        return got ? displayText(got.raw, this.#reader.looks.of(got.style), this.#reader.wb.date1904).trim() : '';
    }
}

function dataOf(cells: SheetCells, source: ChartSource, layout: Layout): ChartData {
    const at = (line: number, point: number): [number, number] => (source.byRows ? [line, point] : [point, line]);
    const first = layout.points[0] as number;
    const last = layout.points[layout.points.length - 1] as number;
    const refOf = (line: number): string => absoluteRef(source.name, ...at(line, first), ...at(line, last));
    const series = layout.series.map((line, k): ChartSeries => {
        const name = cells.text(...at(line, layout.header));
        return {
            name: name || `Series ${k + 1}`,
            nameRef: name ? absoluteRef(source.name, ...at(line, layout.header), ...at(line, layout.header)) : null,
            values: layout.points.map((p) => cells.number(...at(line, p))),
            ref: refOf(line),
        };
    });
    const labels = layout.labels;
    return {
        rows: layout.points.length,
        series,
        labels: labels === null ? null : layout.points.map((p) => cells.text(...at(labels, p))),
        xs: labels === null ? null : layout.points.map((p) => cells.number(...at(labels, p))),
        catRef: labels === null ? null : refOf(labels),
    };
}

/**
 * The chart data of `source`, the range it covers after the cut and where its sheet holds data. Whole columns or
 * rows are limited to the sheet's data; refuses a range without room for names and numbers, or without numbers.
 */
export function readChartData(ctx: XlsxEditContext, source: ChartSource): { data: ChartData; range: CellRange; sheetData: CellRange | null } {
    const cells = new SheetCells(ctx, source.part, source.range);
    const whole = usedPart(source.range, cells.data);
    if (source.byRows ? whole.right <= whole.left : whole.bottom <= whole.top) {
        throw new XlsxArgError(source.byRows ? 'dataRange needs a first column of series names and at least one column of numbers.' : 'dataRange needs a header row and at least one row of numbers below it.');
    }
    const range = cutToData(whole, cells.data);
    const layout = range ? layoutOf(range, source.byRows) : null;
    const data = range && layout?.points.length && layout.series.length ? dataOf(cells, source, layout) : null;
    if (!range || !data || data.series.every((s) => s.values.every((v) => v === null))) {
        throw new XlsxRefusal(`"${sheetRef(source.name, whole)}" holds no numbers to chart. dataRange is the header row and the rows of numbers below it, with the labels in its first column, such as "A1:D13".`);
    }
    return { data, range, sheetData: cells.data };
}
