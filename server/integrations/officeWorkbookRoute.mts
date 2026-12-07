/**
 * The one route for a workbook of the chat, as the Excel part of office_edit says it
 * (./officeFileToolDefs.mts appends it to the Excel operations): an upload is also imported as an
 * analysis copy in Documents (routes/ai/directChat/spreadsheetImportIntake.js), which is for
 * calculations, pivots and dashboards only. A change to the workbook itself, a chart in it included
 * (add_chart), whether the person attached it or the chat built it, is always office_edit on the file,
 * so it becomes a version they see beside the chat and can restore, with their own changes kept; never
 * a rebuild.
 */

export const EXCEL_ROUTE_RULE = 'An uploaded workbook\'s analysis copy in Documents (the documentId in its note) is only for calculations, pivots and dashboards asked for; '
    + 'a change to THEIR workbook or one this chat built, a chart in it too, always goes here (its next version), never to that copy, never a rebuild.';
