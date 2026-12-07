/**
 * The Excel part of office_inspect and office_edit as the model reads them
 * (./officeFileToolDefs.mts builds the definitions per format): the view, the inspect
 * arguments, and the operations with the recipe. Common operations carry their compact
 * signature; rare ones only their name (a wrong call is answered with the signature and an
 * example, core/documents/ooxml/xlsx/opSignatures.mts).
 */

export const EXCEL_INSPECT_VIEW = 'Excel "cells": without range a summary (sheets, header rows, tables, column kinds and number formats, formula counts, warnings, first rows); '
    + 'with range:"Data!A1:H60" or refs:["Data!B:B"] the rows as lines ("A2:D2 | "Pens" | 3 | =B2*C2 → 30", "_×3" = three empty cells). "styles" lists cell formats. '
    + '"compare" (against): changed cells; formula results (totals) same or not.';

export const EXCEL_EDIT_BLOCK = 'Excel refs: "Data!B2:D9", columns "Data!B:D", rows "Data!3:5"; a range may carry its sheet instead of "sheet". '
    + 'set_cells {sheet, cells: {B2: 12.5 | "text" | {formula: "=B2*C2"} | {value, numberFormat} | {date: "2026-01-31"}}, replaceFormula?}; '
    + 'format_range {range | refs, bold?, italic?, underline?, fontName?, fontSize?, fontColor?, fill?: #hex|none, numberFormat?, horizontal?, vertical?, wrap?, border?: {style, color?, sides?: all|outline}}; '
    + 'append_rows {sheet, rows: [[v, …] | {Header: v}], table?}; append_column {sheet, header, values? | formula? (first data row, filled down), numberFormat?}; '
    + 'insert_rows {sheet, before: row | after: row, count?, extendRanges? (true: a SUM just above grows)}; '
    + 'delete_rows {sheet, from, count?}; '
    + 'add_conditional_format {range, kind: dataBar|colorScale|cellIs, operator?, value?, fill?}; insert_picture {sheet, anchor: "E2", image}; '
    + 'add_chart {sheet, type: column|bar|line|pie|area|scatter, dataRange: "A1:D13" (header row + numbers, labels in first column), title?, anchor?, seriesIn?: columns|rows}. '
    + 'Also freeze_panes, autofit_columns, set_column_width, set_row_height, set_table_style, add_sheet, rename_sheet. '
    + 'How: (1) office_inspect "cells" without range for the summary, then only rows you need; with a selection, skip it. '
    + '(2) Never retype data the file holds; change only what changes; never rewrite totals or formulas unless asked. A row above/below X: insert_rows, never move rows with set_cells. (3) One number format per column. '
    + '(4) ONE office_edit with every operation.';

type Schema = { description?: string; items?: { enum?: string[] } };

/** A shared argument's description with Excel's meaning added after the other formats'. */
const joined = (before: unknown, excel: string): string => [(before as Schema | undefined)?.description, excel].filter(Boolean).join(' ');

/** The inspect arguments Excel reads, added to `props`; refs and fields shared with other formats keep their meaning and gain Excel's. */
export function addExcelInspectProperties(props: Record<string, unknown>): void {
    props.sheet = { type: 'string', description: 'Excel: the sheet (or put it in range).' };
    props.range = { type: 'string', description: 'Excel: "Data!A1:H60", or "A1:H60" with sheet.' };
    props.refs = { type: 'array', items: { type: 'string' }, description: joined(props.refs, 'Excel: ranges such as "Data!B2:D9".') };
    props.against = { type: 'string', description: 'Excel compare: "original" or a version.' };
    const fields = (props.fields as Schema | undefined)?.items?.enum ?? [];
    props.fields = {
        type: 'array', items: { type: 'string', enum: [...new Set([...fields, 'format'])] },
        description: joined(props.fields, 'Excel cells: "format" adds each cell\'s look.'),
    };
}
