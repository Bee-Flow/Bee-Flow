/**
 * The one route for a workbook of the chat, as the Excel part of office_edit says it
 * (./officeFileToolDefs.mts appends it to the Excel operations): a change to the workbook itself, a
 * chart in it included (add_chart), whether the person attached it or the chat built it, is always
 * office_edit on the file, so it becomes a version they see beside the chat and can restore, with their
 * own changes kept; never a rebuild. An upload is also imported as an analysis copy
 * (routes/ai/directChat/spreadsheetImportIntake.js, kept out of the Documents list; it opens beside the
 * chat once the AI builds in it) for an analysis asked for; a dashboard over several files is a new
 * workbook (create_spreadsheet). Kept short: the office tool definitions have a size budget.
 */

export const EXCEL_ROUTE_RULE = 'THEIR workbook, or one this chat built, is changed here as its next version, a chart in it too (add_chart), never rebuilt; '
    + 'its analysis copy (documentId in its note) is only for an analysis asked for; a dashboard of several files is a new workbook: create_spreadsheet.';
