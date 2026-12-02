/**
 * The one route for a workbook the person uploaded, as the Excel part of office_edit says it
 * (./officeFileToolDefs.mts appends it to the Excel operations): the upload is also imported as an
 * analysis copy in Documents (routes/ai/directChat/spreadsheetImportIntake.js), which is for
 * calculations and charts only. A change to the person's own workbook is always office_edit on the
 * file, so it becomes a version they see beside the chat and can restore.
 */

export const EXCEL_ROUTE_RULE = 'An uploaded workbook\'s analysis copy in Documents (the documentId in its note) is only for calculations, pivots, charts and dashboards asked for; '
    + 'a change to THEIR workbook always goes here, never to that copy.';
