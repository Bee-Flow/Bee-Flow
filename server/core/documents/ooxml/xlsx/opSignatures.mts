/**
 * The compact signature and one example of every Excel operation. A refusal about an
 * operation's arguments (XlsxArgError) is answered with them, so the model can fix the call
 * without another lookup; an operation name that is close to a real one is answered with the
 * real one's signature. The tool description (integrations/officeExcelGuide.mts) shows the
 * common ones in full.
 */

const TARGET = 'sheet, range ("B2:D9", or "Data!B2:D9" without sheet)';

export const SIGNATURES: Readonly<Record<string, { sig: string; example: string }>> = Object.freeze({
    set_cells: {
        sig: 'set_cells {sheet, cells: {"B2": value | {formula:"=B2*C2"} | {value, numberFormat} | {date:"2026-01-31"}}, replaceFormula? (true only when the person asked to change existing formulas or totals)}',
        example: '{"op":"set_cells","sheet":"Data","cells":{"B2":12.5,"D2":{"formula":"=B2*C2"}}}',
    },
    format_range: {
        sig: `format_range {${TARGET} | refs:["Data!A1:D1"], bold?, italic?, underline?, fontName?, fontSize? (pt), fontColor?, fill? (#hex|none), numberFormat?, horizontal?: left|center|right, vertical?: top|center|bottom, wrap?, border?: {style: thin|medium|thick|dashed|dotted|double|hair|none, color?, sides?: all|outline|[left,right,top,bottom]}}`,
        example: '{"op":"format_range","range":"Data!A1:D1","bold":true,"fill":"#DDEBF7","border":{"style":"thin","sides":["bottom"]}}',
    },
    set_column_width: { sig: 'set_column_width {sheet, columns: "B" | "B:D", width (characters)}', example: '{"op":"set_column_width","sheet":"Data","columns":"A:C","width":18}' },
    set_row_height: { sig: 'set_row_height {sheet, rows: "2" | "2:5", height (pt)}', example: '{"op":"set_row_height","sheet":"Data","rows":"1","height":30}' },
    autofit_columns: { sig: 'autofit_columns {sheet, columns?: "A:D" (default every used column)}', example: '{"op":"autofit_columns","sheet":"Data"}' },
    freeze_panes: { sig: 'freeze_panes {sheet, rows (rows kept on top, 0 = none), columns? (columns kept on the left)}', example: '{"op":"freeze_panes","sheet":"Data","rows":1}' },
    set_table_style: {
        sig: 'set_table_style {table (name) | sheet (its only table), style: TableStyleLight1-21|TableStyleMedium1-28|TableStyleDark1-11, bandedRows?, bandedColumns?, firstColumn?, lastColumn?}',
        example: '{"op":"set_table_style","table":"Sales","style":"TableStyleMedium2","bandedRows":true}',
    },
    add_conditional_format: {
        sig: `add_conditional_format {${TARGET}, kind: dataBar|colorScale|cellIs; dataBar: color?; colorScale: colors?: [low, high] | [low, mid, high]; cellIs: operator: greaterThan|lessThan|between|notBetween|equal|notEqual|greaterThanOrEqual|lessThanOrEqual, value, value2? (between), fill?, fontColor?, bold?}`,
        example: '{"op":"add_conditional_format","range":"Data!D2:D200","kind":"cellIs","operator":"lessThan","value":0,"fill":"#FFC7CE","fontColor":"#9C0006"}',
    },
    insert_picture: {
        sig: 'insert_picture {sheet, anchor: "E2" (top-left cell), image: an image ref (asset:img_… or an attached image name), width? (px, default the picture\'s own size up to 480), height? (px; default keeps the proportions)}',
        example: '{"op":"insert_picture","sheet":"Data","anchor":"F2","image":"asset:img_1a2b","width":320}',
    },
    add_chart: {
        sig: 'add_chart {sheet, type: column|bar|line|pie|area|scatter, dataRange: "A1:D13" (the header row and the numbers; labels in its first column, one series per other column; "Data!A1:D13" when the data is on another sheet), title?, anchor? (top-left cell, default two columns right of the data), seriesIn?: columns|rows (default columns)}',
        example: '{"op":"add_chart","sheet":"Sales","type":"column","dataRange":"A1:C13","title":"Revenue per month"}',
    },
    append_rows: {
        sig: 'append_rows {sheet, rows: [[v, …] | {"Header": v}], table?, fillDown?}',
        example: '{"op":"append_rows","sheet":"Data","rows":[["Pens",3,1.5],{"Item":"Ink","Qty":2}]}',
    },
    insert_rows: {
        sig: 'insert_rows {sheet, before: row | after: row, count? (default 1), extendRanges? (true: ranges ending on the row above, such as a totals SUM, grow over the new rows)}',
        example: '{"op":"insert_rows","sheet":"Staff","before":11,"extendRanges":true}',
    },
    delete_rows: {
        sig: 'delete_rows {sheet, from: row, count? (default 1)}',
        example: '{"op":"delete_rows","sheet":"Staff","from":4,"count":2}',
    },
    append_column: {
        sig: 'append_column {sheet, header, values?: [v, …] | formula?: "=C2*0.2" (first data row, filled down), numberFormat?, table?}',
        example: '{"op":"append_column","sheet":"Data","header":"VAT","formula":"=D2*0.21","numberFormat":"0.00"}',
    },
    add_sheet: { sig: 'add_sheet {name, rows?: [[v, …]]}', example: '{"op":"add_sheet","name":"Summary","rows":[["Total","=SUM(Data!D:D)"]]}' },
    rename_sheet: { sig: 'rename_sheet {sheet, name}', example: '{"op":"rename_sheet","sheet":"Sheet1","name":"Data"}' },
});

/** Names that are close to a real operation. */
export const ALIASES: Readonly<Record<string, string>> = Object.freeze({
    set_cell: 'set_cells', write_cells: 'set_cells', update_cells: 'set_cells', set_values: 'set_cells', set_formula: 'set_cells',
    format_cells: 'format_range', set_format: 'format_range', set_font: 'format_range', set_number_format: 'format_range', set_fill: 'format_range',
    set_border: 'format_range', bold: 'format_range',
    autofit: 'autofit_columns', autofit_column: 'autofit_columns', auto_fit: 'autofit_columns', fit_columns: 'autofit_columns',
    freeze: 'freeze_panes', freeze_rows: 'freeze_panes', freeze_header: 'freeze_panes', unfreeze_panes: 'freeze_panes',
    table_style: 'set_table_style', format_table: 'set_table_style',
    conditional_format: 'add_conditional_format', add_data_bar: 'add_conditional_format', add_color_scale: 'add_conditional_format', highlight_cells: 'add_conditional_format',
    add_picture: 'insert_picture', insert_image: 'insert_picture', add_image: 'insert_picture',
    chart: 'add_chart', insert_chart: 'add_chart', create_chart: 'add_chart', new_chart: 'add_chart', add_graph: 'add_chart', insert_graph: 'add_chart', create_graph: 'add_chart',
    add_rows: 'append_rows', insert_row: 'insert_rows', add_row: 'append_rows', insert_rows_above: 'insert_rows', insert_row_above: 'insert_rows', add_column: 'append_column', create_sheet: 'add_sheet',
    delete_row: 'delete_rows', remove_rows: 'delete_rows', remove_row: 'delete_rows',
    column_width: 'set_column_width', set_width: 'set_column_width', row_height: 'set_row_height',
});

/** "<problem> Signature: … Example: …" for an operation's arguments. */
export function withSignature(op: string, problem: string): string {
    const s = SIGNATURES[op];
    return s ? `${problem} Signature: ${s.sig}. Example: ${s.example}` : problem;
}
