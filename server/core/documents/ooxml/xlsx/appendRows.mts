/**
 * append_rows { sheet, rows: [[v, v, ...] | { "Header or column": v }], table?, fillDown? }
 *
 * Rows go below the last data row of the table (or of the sheet), each cell in the
 * format of the cell above it, the row's height and format copied too. With
 * fillDown, a column whose last row holds a formula gets that formula moved down
 * for each new row unless a value is given; a table's calculated columns always
 * do. A table, the autoFilter, conditional formats, data validations and the print
 * area that end at the last row are extended over the new rows.
 * Refused: a table with a totals row, rows below a table that are not empty.
 */
import { MAX_ROW } from './cellRef.mts';
import { readCell } from './cellRead.mts';
import { readCellInput, type CellInput } from './cellInput.mts';
import { writeCellXml } from './cellWrite.mts';
import { XlsxRefusal, type OpOutcome, type XlsxEditContext } from './editContext.mts';
import { sheetRef } from './sheetRef.mts';
import { appendTarget, chooseTable, columnForKey, describeHeaders, headerTexts, readEnvOf, type AppendTarget } from './appendTarget.mts';
import { shiftFormula } from './formulaRewrite.mts';
import { growDefinedNames, growSheetRanges, type Edge } from './growRanges.mts';
import { chartsReading } from './linkedParts.mts';
import { prefixOf } from './sheetFacts.mts';
import type { SheetScan } from './sheetScan.mts';
import { planRows, type RowPlan } from './sheetWriter.mts';
import { growTable } from './tables.mts';

const COPIED_ROW_ATTRIBUTES = ['s', 'customFormat', 'ht', 'customHeight'];

function readRowValues(raw: unknown, k: number, headers: Map<number, string>, target: AppendTarget): Map<number, CellInput> {
    const out = new Map<number, CellInput>();
    const put = (col: number, value: unknown): void => {
        const input = readCellInput(value, `row ${k + 1}`);
        if (typeof input === 'string') throw new XlsxRefusal(input);
        out.set(col, input);
    };
    if (Array.isArray(raw)) {
        raw.forEach((value, i) => put(target.left + i, value));
        return out;
    }
    if (!raw || typeof raw !== 'object') throw new XlsxRefusal(`Row ${k + 1} must be a list of values or an object from column header to value.`);
    for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
        const col = columnForKey(key, headers, target);
        if (col === null) throw new XlsxRefusal(`Row ${k + 1} names a column "${key}" that is not there. The columns are: ${describeHeaders(headers)}.`);
        put(col, value);
    }
    return out;
}

interface Template {
    styles: Map<number, number | null>;
    formulas: Map<number, string>;
    rowAttributes: string;
}

function templateOf(ctx: XlsxEditContext, scan: SheetScan, target: AppendTarget): Template {
    const row = target.lastRow && target.lastRow !== target.headerRow ? scan.rows.get(target.lastRow) : undefined;
    const env = readEnvOf(ctx, scan);
    const styles = new Map<number, number | null>();
    const formulas = new Map<number, string>();
    for (const cell of row?.cells ?? []) {
        styles.set(cell.col, cell.style);
        const formula = readCell(cell, env).formula;
        if (formula) formulas.set(cell.col, formula);
    }
    const attrs = row ? row.el.attributes.filter((a) => COPIED_ROW_ATTRIBUTES.includes(a.name)).map((a) => ` ${a.name}="${a.value}"`).join('') : '';
    return { styles, formulas, rowAttributes: attrs };
}

function calculatedColumns(target: AppendTarget): Set<number> {
    const out = new Set<number>();
    target.table?.columns.forEach((c, i) => {
        if (c.calculatedColumnFormula) out.add(target.left + i);
    });
    return out;
}

function assertEmptyBelow(scan: SheetScan, target: AppendTarget, first: number, last: number): void {
    if (!target.table) return;
    for (let r = first; r <= last; r += 1) {
        const busy = scan.rows.get(r)?.cells.find((c) => c.hasData && c.col >= target.left && c.col <= target.right);
        if (busy) throw new XlsxRefusal(`Row ${r} below table ${target.table.displayName} is not empty, so rows cannot be added to the table without overwriting it.`);
    }
}

interface RowsPlan {
    plan: Map<number, RowPlan>;
    formulas: number;
    right: number;
}

function planNewRows(ctx: XlsxEditContext, scan: SheetScan, target: AppendTarget, values: Array<Map<number, CellInput>>, fillDown: boolean): RowsPlan {
    const template = templateOf(ctx, scan, target);
    const calculated = calculatedColumns(target);
    const plan = new Map<number, RowPlan>();
    let formulas = 0;
    let right = target.right;
    values.forEach((given, k) => {
        const r = target.lastRow + 1 + k;
        const cells = new Map<number, string>();
        right = Math.max(right, ...given.keys());
        for (let col = target.left; col <= Math.max(target.right, ...given.keys()); col += 1) {
            const baseStyle = template.styles.get(col) ?? null;
            const above = template.formulas.get(col);
            let input = given.get(col);
            if (!input && above && (fillDown || calculated.has(col))) input = { content: { kind: 'formula', formula: shiftFormula(above, r - target.lastRow, 0) ?? above } };
            if (input?.content.kind === 'formula') formulas += 1;
            if (input) cells.set(col, writeCellXml(ctx, scan, { row: r, col, input, baseStyle }));
            else if (baseStyle) cells.set(col, writeCellXml(ctx, scan, { row: r, col, input: { content: { kind: 'empty' } }, baseStyle }));
        }
        plan.set(r, { cells, newRowAttributes: template.rowAttributes });
    });
    return { plan, formulas, right };
}

function appendWarnings(ctx: XlsxEditContext, sheet: string, lastRow: number, formulas: number): string[] {
    const warnings = formulas ? [`Excel calculates the ${formulas} new formula${formulas === 1 ? '' : 's'} when the file is opened.`] : [];
    for (const chart of lastRow ? chartsReading(ctx.draft, ctx.workbook(), sheet, lastRow) : []) {
        warnings.push(`The chart "${chart}" reads data that ends at row ${lastRow}; charts are not changed, so it does not show the new rows.`);
    }
    return warnings;
}

export function appendRows(ctx: XlsxEditContext, args: Record<string, unknown>): OpOutcome {
    const entry = ctx.sheet(args.sheet);
    const rows = args.rows;
    if (!Array.isArray(rows) || !rows.length) throw new XlsxRefusal('append_rows needs "rows": a list of rows to add.');
    const table = chooseTable(ctx, entry.part, entry.name, args.table);
    const firstScan = ctx.scan(entry.part, { keepTail: !table });
    const target = appendTarget(ctx, entry.part, entry.name, args.table, firstScan);
    if (target.table && target.table.totalsRows > 0) throw new XlsxRefusal(`Table ${target.table.displayName} has a totals row; adding rows above a totals row is not supported yet.`);
    const first = target.lastRow + 1;
    const last = target.lastRow + rows.length;
    if (last > MAX_ROW) throw new XlsxRefusal('These rows would go past the last row a sheet can have.');
    const wanted = (r: number): boolean => r === target.lastRow || r === target.headerRow || (r >= first && r <= last);
    const scan = table ? ctx.scan(entry.part, { wantRow: wanted }) : firstScan;
    assertEmptyBelow(scan, target, first, last);
    const headers = headerTexts(ctx, scan, target);
    const values = rows.map((raw, k) => readRowValues(raw, k, headers, target));
    const { plan, formulas, right } = planNewRows(ctx, scan, target, values, args.fillDown === true);
    const edge: Edge = { side: 'bottom', at: target.lastRow, by: rows.length, from: target.left, to: right };
    ctx.draft.splice(entry.part, [...planRows(scan, plan, prefixOf(scan)), ...(target.lastRow ? growSheetRanges(scan, edge) : [])]);
    if (target.table) growTable(ctx.draft, target.table, { bottom: Math.max(last, target.table.ref.bottom) });
    if (target.lastRow) growDefinedNames(ctx.draft, ctx.workbook(), entry, edge);
    ctx.valuesChanged(entry.part, formulas > 0, [{ top: first, left: target.left, bottom: last, right }]);
    const where = target.table ? `table ${target.table.displayName} on "${entry.name}"` : `"${entry.name}"`;
    return {
        warnings: appendWarnings(ctx, entry.name, target.lastRow, formulas), summary: `Added ${rows.length} row${rows.length === 1 ? '' : 's'} to ${where} (rows ${first} to ${last}).`,
        refs: [sheetRef(entry.name, { top: first, left: target.left, bottom: last, right })], show: 'values',
    };
}
