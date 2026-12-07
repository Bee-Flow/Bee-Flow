/**
 * The xlsx edit operations by name (each { op: '<name>', ...arguments }):
 *
 *   set_cells               { sheet, cells: { "B2": value | { formula } | { value, numberFormat } | { date } } }
 *   format_range            { sheet, range | refs, bold?, italic?, underline?, fontName?, fontSize?, fontColor?,
 *                             fill?, numberFormat?, horizontal?, vertical?, wrap?, border?: { style, color?, sides? } }
 *   set_column_width        { sheet, columns: "B" | "B:D", width }
 *   set_row_height          { sheet, rows: "2" | "2:5", height }
 *   autofit_columns         { sheet, columns? }                                   ./autofit.mts
 *   freeze_panes            { sheet, rows, columns? }                             ./freezePanes.mts
 *   set_table_style         { table | sheet, style, bandedRows?, ... }           ./tableStyle.mts
 *   add_conditional_format  { sheet, range, kind: dataBar | colorScale | cellIs } ./conditionalFormat.mts
 *   insert_picture          { sheet, anchor, image, width?, height? }             ./picture.mts
 *   add_chart               { sheet, type, dataRange, title?, anchor?, seriesIn? } ./chart.mts
 *   append_rows             { sheet, rows: [[...] | { header: value }], table?, fillDown? }
 *   append_column           { sheet, header, values? | formula?, numberFormat?, table? }
 *   insert_rows             { sheet, before | after, count?, extendRanges? }       ./insertRows.mts
 *   delete_rows             { sheet, from, count? }                               ./deleteRows.mts
 *   add_sheet               { name, rows? }
 *   rename_sheet            { sheet, name }
 *
 * The full signatures with an example are in ./opSignatures.mts. Operations this engine does
 * not do yet are refused by name with a sentence that says so (refusalFor), and a name close to
 * a real operation is answered with that operation's signature.
 */
import { appendColumn } from './appendColumn.mts';
import { addChart } from './chart.mts';
import { appendRows } from './appendRows.mts';
import { autofitColumns } from './autofit.mts';
import { deleteRows } from './deleteRows.mts';
import { addConditionalFormat } from './conditionalFormat.mts';
import { setColumnWidth, setRowHeight } from './dimensions.mts';
import type { OpOutcome, XlsxEditContext } from './editContext.mts';
import { formatRange } from './formatRange.mts';
import { freezePanes } from './freezePanes.mts';
import { ALIASES, SIGNATURES } from './opSignatures.mts';
import { insertPicture } from './picture.mts';
import { insertRows } from './insertRows.mts';
import { setCells } from './setCells.mts';
import { addSheet, renameSheet } from './sheets.mts';
import { setTableStyle } from './tableStyle.mts';

export type Operation = (ctx: XlsxEditContext, args: Record<string, unknown>) => OpOutcome;

export const OPERATIONS: Readonly<Record<string, Operation>> = Object.freeze({
    set_cells: setCells,
    format_range: formatRange,
    set_column_width: setColumnWidth,
    set_row_height: setRowHeight,
    autofit_columns: autofitColumns,
    freeze_panes: freezePanes,
    set_table_style: setTableStyle,
    add_conditional_format: addConditionalFormat,
    insert_picture: insertPicture,
    add_chart: addChart,
    append_rows: appendRows,
    append_column: appendColumn,
    insert_rows: insertRows,
    delete_rows: deleteRows,
    add_sheet: addSheet,
    rename_sheet: renameSheet,
});

const CHANGE_CHART = 'Changing or removing a chart the workbook already holds is not supported yet; add_chart adds a new chart.';

const NOT_YET: Readonly<Record<string, string>> = Object.freeze({
    insert_columns: 'Inserting columns in the middle of a sheet is not supported yet; a column can be added on the right with append_column.',
    delete_columns: 'Deleting columns is not supported yet.',
    delete_sheet: 'Deleting a sheet is not supported yet.',
    pivot: 'Changing pivot tables is not supported yet.',
    refresh_pivot: 'Changing pivot tables is not supported yet.',
    set_chart_data: CHANGE_CHART,
    edit_chart: CHANGE_CHART,
    update_chart: CHANGE_CHART,
    change_chart: CHANGE_CHART,
    delete_chart: CHANGE_CHART,
    remove_chart: CHANGE_CHART,
    merge_cells: 'Merging or unmerging cells is not supported yet.',
    unmerge_cells: 'Merging or unmerging cells is not supported yet.',
});

export function refusalFor(op: string): string {
    if (Object.hasOwn(NOT_YET, op)) return NOT_YET[op] as string;
    const alias = Object.hasOwn(ALIASES, op) ? ALIASES[op] : undefined;
    if (alias) return `"${op}" is not an operation for Excel files; use ${alias}: ${SIGNATURES[alias]?.sig}. Example: ${SIGNATURES[alias]?.example}`;
    return `"${op || '(none)'}" is not an operation for Excel files. The operations are: ${Object.keys(OPERATIONS).join(', ')}.`;
}
