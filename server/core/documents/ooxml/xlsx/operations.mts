/**
 * The xlsx edit operations by name (each { op: '<name>', ...arguments }):
 *
 *   set_cells         { sheet, cells: { "B2": value | { formula } | { value, numberFormat } | { date } } }
 *   format_range      { sheet, range, bold?, italic?, underline?, fontColor?, fill?, numberFormat?,
 *                       horizontal?, vertical?, wrap?, border?: { style, color?, sides? } }
 *   set_column_width  { sheet, columns: "B" | "B:D", width }
 *   set_row_height    { sheet, rows: "2" | "2:5", height }
 *   append_rows       { sheet, rows: [[...] | { header: value }], table?, fillDown? }
 *   append_column     { sheet, header, values? | formula?, numberFormat?, table? }
 *   add_sheet         { name, rows? }
 *   rename_sheet      { sheet, name }
 *
 * Operations this engine does not do yet are refused by name with a sentence that
 * says so (refusalFor), so the model can tell the person instead of guessing.
 */
import { appendColumn } from './appendColumn.mts';
import { appendRows } from './appendRows.mts';
import { setColumnWidth, setRowHeight } from './dimensions.mts';
import type { OpOutcome, XlsxEditContext } from './editContext.mts';
import { formatRange } from './formatRange.mts';
import { setCells } from './setCells.mts';
import { addSheet, renameSheet } from './sheets.mts';

export type Operation = (ctx: XlsxEditContext, args: Record<string, unknown>) => OpOutcome;

export const OPERATIONS: Readonly<Record<string, Operation>> = Object.freeze({
    set_cells: setCells,
    format_range: formatRange,
    set_column_width: setColumnWidth,
    set_row_height: setRowHeight,
    append_rows: appendRows,
    append_column: appendColumn,
    add_sheet: addSheet,
    rename_sheet: renameSheet,
});

const NOT_YET: Readonly<Record<string, string>> = Object.freeze({
    insert_rows: 'Inserting rows in the middle of a sheet is not supported yet; rows can be added at the end with append_rows.',
    delete_rows: 'Deleting rows is not supported yet.',
    insert_columns: 'Inserting columns in the middle of a sheet is not supported yet; a column can be added on the right with append_column.',
    delete_columns: 'Deleting columns is not supported yet.',
    delete_sheet: 'Deleting a sheet is not supported yet.',
    pivot: 'Changing pivot tables is not supported yet.',
    refresh_pivot: 'Changing pivot tables is not supported yet.',
    chart: 'Changing charts or the data a chart shows is not supported yet.',
    set_chart_data: 'Changing charts or the data a chart shows is not supported yet.',
    merge_cells: 'Merging or unmerging cells is not supported yet.',
    unmerge_cells: 'Merging or unmerging cells is not supported yet.',
});

export function refusalFor(op: string): string {
    if (Object.hasOwn(NOT_YET, op)) return NOT_YET[op] as string;
    return `"${op || '(none)'}" is not an operation for Excel files. The operations are: ${Object.keys(OPERATIONS).join(', ')}.`;
}
