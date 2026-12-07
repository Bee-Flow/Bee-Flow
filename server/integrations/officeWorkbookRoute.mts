/**
 * The one route for a workbook the person uploaded, as the Excel part of office_edit says it
 * (./officeFileToolDefs.mts appends it to the Excel operations): a change to the person's own
 * workbook, a chart in it included (add_chart), is always office_edit on the file, so it becomes a
 * version they see beside the chat and can restore. The upload is also imported as an analysis copy
 * (routes/ai/directChat/spreadsheetImportIntake.js, kept out of the Documents list; it opens beside
 * the chat once the AI builds in it) for an analysis asked for; a dashboard over several files is a
 * new workbook (create_spreadsheet). Kept short: the office tool definitions have a size budget.
 */

export const EXCEL_ROUTE_RULE = 'THEIR workbook is changed here, a chart in it too (add_chart); its analysis copy (documentId in its note) is only for an analysis asked for; '
    + 'a dashboard of several files is a new workbook: create_spreadsheet.';
