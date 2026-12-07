// GENERATED from agent-hub/src/components/chat/MessageItem/officeExcelSteps.ts by scripts/gen-shared-mirror.mjs — do not edit
/**
 * The activity row of an office_edit on a workbook says what the change does (server
 * core/documents/ooxml/xlsx/operations.mts): cells filled in, rows added, sheets changed, values
 * highlighted or a chart added. Formatting and pictures use the shared "Restyled" and "Put a picture in" rows.
 */

/** Excel operations that only change the look. */
export const EXCEL_FORMAT_OPS = ['autofit_columns', 'freeze_panes', 'set_table_style', 'add_conditional_format'] as const;
export const EXCEL_PICTURE_OPS = ['insert_picture'] as const;

export const EXCEL_EDIT_KINDS = {
    cells: ['office_excel.step_cells_done', 'Filled in cells in {name}', 'office_excel.step_cells_doing', 'Filling in cells in {name}'],
    rows: ['office_excel.step_rows_done', 'Added rows to {name}', 'office_excel.step_rows_doing', 'Adding rows to {name}'],
    sheets: ['office_excel.step_sheets_done', 'Updated the sheets of {name}', 'office_excel.step_sheets_doing', 'Updating the sheets of {name}'],
    highlight: ['office_excel.step_highlight_done', 'Highlighted values in {name}', 'office_excel.step_highlight_doing', 'Highlighting values in {name}'],
    chart: ['office_excel.step_chart_done', 'Added a chart to {name}', 'office_excel.step_chart_doing', 'Adding a chart to {name}'],
} as const;

const KIND_OF_OP: Readonly<Record<string, keyof typeof EXCEL_EDIT_KINDS>> = {
    set_cells: 'cells',
    append_rows: 'rows',
    append_column: 'rows',
    insert_rows: 'rows',
    add_sheet: 'sheets',
    rename_sheet: 'sheets',
    add_conditional_format: 'highlight',
    add_chart: 'chart',
};

/** The Excel kind when every operation has the same one, else null. */
export function excelEditKind(names: readonly string[]): keyof typeof EXCEL_EDIT_KINDS | null {
    const kinds = new Set(names.map((n) => KIND_OF_OP[n] ?? null));
    const [only] = [...kinds];
    return kinds.size === 1 && only ? only : null;
}
