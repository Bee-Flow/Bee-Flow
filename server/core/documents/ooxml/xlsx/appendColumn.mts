/**
 * append_column { sheet, header, values?: [v, ...] | formula?: "=C2*0.2", numberFormat?, table? }
 *
 * A column to the right of the table (or of the data on the sheet): the header in
 * the format of the header to its left, then one cell per data row in the format of
 * the cell to its left. A formula is written for the first data row as given and
 * moved down for every other row (relative references follow the row). A table
 * gets the column in its range and column list; the column takes the width of the
 * column to its left; an autoFilter and the print area that end at the old right
 * edge are extended.
 * Refused: a sheet without data, a header that a table already has, a non-empty
 * column next to a table, both values and a formula.
 */
import { cellName, columnLetters, MAX_COL } from './cellRef.mts';
import { readCellInput, readFormula, type CellInput } from './cellInput.mts';
import { cellXmlAt } from './cellWrite.mts';
import { columnWidth, columnWidthSplices } from './dimensions.mts';
import { XlsxRefusal, type OpOutcome, type XlsxEditContext } from './editContext.mts';
import { sheetRef } from './sheetRef.mts';
import { appendTarget, type AppendTarget } from './appendTarget.mts';
import { shiftFormula } from './formulaRewrite.mts';
import { growAutoFilter, growDefinedNames, type Edge } from './growRanges.mts';
import { prefixOf, styleInRow } from './sheetFacts.mts';
import type { RowInfo, SheetScan } from './sheetScan.mts';
import { planRows, rowSplices, type RowPlan } from './sheetWriter.mts';
import type { Splice, XmlElement } from '../xmlSpans.mts';
import { growTable } from './tables.mts';

interface ColumnInput {
    header: string;
    values: CellInput[] | null;
    formula: string | null;
    numberFormat?: string;
}

function readInput(args: Record<string, unknown>): ColumnInput {
    const header = readCellInput(args.header, 'the header');
    if (typeof header === 'string') throw new XlsxRefusal(header);
    if (header.content.kind !== 'string' || !header.content.value.trim()) throw new XlsxRefusal('append_column needs "header": the text at the top of the new column.');
    if (args.values !== undefined && args.formula !== undefined) throw new XlsxRefusal('Give either "values" or "formula" for the new column, not both.');
    if (args.numberFormat !== undefined && (typeof args.numberFormat !== 'string' || !args.numberFormat.trim())) throw new XlsxRefusal('A number format must be a format code such as 0.00.');
    const numberFormat = args.numberFormat as string | undefined;
    if (args.formula !== undefined) {
        const f = readFormula('the new column', args.formula);
        if ('problem' in f) throw new XlsxRefusal(f.problem);
        return { header: header.content.value, values: null, formula: f.formula, numberFormat };
    }
    if (args.values !== undefined && !Array.isArray(args.values)) throw new XlsxRefusal('"values" must be a list with one value per row.');
    const values = (args.values as unknown[] | undefined)?.map((v, i) => {
        const input = readCellInput(v, `row ${i + 1} of the new column`);
        if (typeof input === 'string') throw new XlsxRefusal(input);
        return numberFormat && input.numberFormat === undefined ? { ...input, numberFormat } : input;
    }) ?? null;
    return { header: header.content.value, values, formula: null, numberFormat };
}

function dataRows(target: AppendTarget): { first: number; last: number } {
    const first = target.headerRow === null ? (target.table?.ref.top ?? 1) : target.headerRow + 1;
    const last = target.table ? target.table.ref.bottom - target.table.totalsRows : target.lastRow;
    return { first, last };
}

/** What goes into `row` of the new column, or null. */
function inputForRow(target: AppendTarget, input: ColumnInput, row: number): CellInput | null {
    if (row === target.headerRow) return { content: { kind: 'string', value: input.header } };
    const { first, last } = dataRows(target);
    if (row < first || row > last) return null;
    const k = row - first;
    if (input.formula !== null) return { content: { kind: 'formula', formula: shiftFormula(input.formula, k, 0) ?? input.formula }, numberFormat: input.numberFormat };
    return input.values && k < input.values.length ? (input.values[k] as CellInput) : null;
}

/** Writes the new column row by row while the sheet is streamed (one row held at a time). */
class ColumnWriter {
    readonly splices: Splice[] = [];
    readonly seen = new Set<number>();
    formulas = 0;
    blockedRow: number | null = null;
    error: unknown = null;
    readonly ctx: XlsxEditContext;
    readonly target: AppendTarget;
    readonly col: number;
    readonly input: ColumnInput;
    source = '';

    constructor(ctx: XlsxEditContext, target: AppendTarget, col: number, input: ColumnInput) {
        this.ctx = ctx;
        this.target = target;
        this.col = col;
        this.input = input;
    }

    write(row: RowInfo | undefined, r: number, root: XmlElement, prefix: string): string | null {
        const cell = inputForRow(this.target, this.input, r);
        if (!cell) return null;
        if (cell.content.kind === 'formula') this.formulas += 1;
        const site = { prefix, existing: row?.cells.find((c) => c.col === this.col), baseStyle: styleInRow(root, row, this.col - 1) };
        return cellXmlAt(this.ctx, site, { row: r, col: this.col, input: cell });
    }

    row(row: RowInfo, root: XmlElement): void {
        this.seen.add(row.r);
        try {
            if (this.target.table && row.cells.some((c) => c.col === this.col && c.hasData)) {
                this.blockedRow ??= row.r;
                return;
            }
            const xml = this.write(row, row.r, root, row.el.prefix ? `${row.el.prefix}:` : '');
            if (xml) this.splices.push(...rowSplices(this.source, row, new Map([[this.col, xml]])));
        } catch (err) {
            this.error ??= err;
        }
    }

    /** New rows for the positions that had no <row> yet. */
    missing(scan: SheetScan, top: number, bottom: number): Map<number, RowPlan> {
        const plan = new Map<number, RowPlan>();
        for (let r = top; r <= bottom; r += 1) {
            if (this.seen.has(r)) continue;
            const xml = this.write(undefined, r, scan.root, prefixOf(scan));
            if (xml) plan.set(r, { cells: new Map([[this.col, xml]]) });
        }
        return plan;
    }
}

interface ColumnJob {
    target: AppendTarget;
    col: number;
    input: ColumnInput;
    top: number;
    bottom: number;
}

function checkColumn({ target, col, input }: ColumnJob): void {
    if (col > MAX_COL) throw new XlsxRefusal('There is no room for another column on this sheet.');
    const clash = target.table?.columns.find((c) => c.name.toLowerCase() === input.header.toLowerCase());
    if (clash && target.table) throw new XlsxRefusal(`Table ${target.table.displayName} already has a column called "${clash.name}".`);
    const { first, last } = dataRows(target);
    if (input.values && input.values.length > last - first + 1) throw new XlsxRefusal(`There are ${input.values.length} values but only ${Math.max(0, last - first + 1)} rows of data.`);
}

function writeColumn(ctx: XlsxEditContext, part: string, job: ColumnJob): { scan: SheetScan; writer: ColumnWriter } {
    const { target, col, input, top, bottom } = job;
    checkColumn(job);
    const writer = new ColumnWriter(ctx, target, col, input);
    writer.source = ctx.draft.text(part);
    const scan = ctx.scan(part, { wantRow: (r) => r >= top && r <= bottom, shallow: true, onRow: (row, root) => writer.row(row, root) });
    if (writer.error) throw writer.error;
    if (writer.blockedRow !== null && target.table) {
        throw new XlsxRefusal(`Column ${columnLetters(col)} next to table ${target.table.displayName} is not empty (row ${writer.blockedRow}), so the table cannot grow into it.`);
    }
    return { scan, writer };
}

function formulaWarning(formulas: number): string[] {
    return formulas ? [`Excel calculates the ${formulas} new formula${formulas === 1 ? '' : 's'} when the file is opened.`] : [];
}

export function appendColumn(ctx: XlsxEditContext, args: Record<string, unknown>): OpOutcome {
    const entry = ctx.sheet(args.sheet);
    const input = readInput(args);
    const target = appendTarget(ctx, entry.part, entry.name, args.table, ctx.scan(entry.part, { shallow: true }));
    if (!target.lastRow) throw new XlsxRefusal(`"${entry.name}" has no data to add a column to.`);
    if (!target.table && target.headerRow === null) throw new XlsxRefusal(`"${entry.name}" has no header row to add a column to.`);
    const col = target.right + 1;
    const top = target.table?.ref.top ?? target.headerRow ?? 1;
    const bottom = target.table?.ref.bottom ?? target.lastRow;
    const { scan, writer } = writeColumn(ctx, entry.part, { target, col, input, top, bottom });
    const formulas = writer.formulas;
    const width = columnWidth(scan, col - 1);
    const edge: Edge = { side: 'right', at: col - 1, by: 1, from: top, to: bottom };
    const written = { top, left: col, bottom, right: col };
    const splices = [...writer.splices, ...planRows(scan, writer.missing(scan, top, bottom), prefixOf(scan), written), ...(target.table ? [] : growAutoFilter(scan, edge))];
    if (width !== null && columnWidth(scan, col) === null) splices.push(...columnWidthSplices(scan, col, col, width));
    ctx.draft.splice(entry.part, splices);
    if (target.table) growTable(ctx.draft, target.table, { newColumn: input.header });
    growDefinedNames(ctx.draft, ctx.workbook(), entry, edge);
    ctx.valuesChanged(entry.part, formulas > 0, [written]);
    const where = target.table ? `table ${target.table.displayName} on "${entry.name}"` : `"${entry.name}"`;
    return {
        summary: `Added column ${columnLetters(col)} "${input.header}" to ${where} (${cellName(top, col)}:${cellName(bottom, col)}).`, warnings: formulaWarning(formulas),
        refs: [sheetRef(entry.name, written)], show: 'values',
    };
}
