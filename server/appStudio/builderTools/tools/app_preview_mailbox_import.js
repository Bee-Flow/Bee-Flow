// @typecheck strict
'use strict';
// The dry run of app_set_mailbox_import: nothing is saved or written. Logic in ../mailboxImportTool.mts.
const { MAILBOX_IMPORT_SCHEMA } = require('../mailboxImportSchema.js');

module.exports = {
    name: 'app_preview_mailbox_import',
    since: 3,
    description: 'Dry run of app_set_mailbox_import, with the same arguments: reads the mailbox now and answers which attached files the first sync would import '
        + '{ mailbox, filesFound, alreadyImported, wouldImport, files: [{ file, sheet, totalRows, rows (the first 10, as they would land in the table; with rowFilter the first 10 it keeps), filtered { read, kept } (with rowFilter), mapping [{ field, column }], '
        + 'ignoredColumns, missingColumns, unreadableCells } or { file, problem: { code, message } }], notShown, recentImports: [{ file, outcome (imported or skipped), rows, code, message, at }] (the newest files earlier syncs handled, when there are any: a skipped file says why), '
        + 'fileSample: { file, message, header, rows (with rowFilter only the rows it keeps), rowFilter { read, kept, errors } or { problem }, columns: [{ column, kind, type }], proposedTable, fit: [{ column, field, misfits }] } }. '
        + 'Without tableId it answers the newest matching file only: { file, message (subject, from, receivedAt), sheets, sheet, headerRow, header, rows, columns: [{ column, kind, type, wouldBeEmpty?, choiceOptions? }], proposedTable: { name, fields, columns } }. '
        + 'Nothing is saved, nothing is written to a table. Call this FIRST, show the person the rows and the proposed fields, then save with app_set_mailbox_import (tableId, or createTable: true). Only the app owner can use this.',
    schema: MAILBOX_IMPORT_SCHEMA,
    apply: (/** @type {Record<string, unknown>} */ draftWrap, /** @type {Record<string, unknown>} */ args) => require('../mailboxImportTool.mts').applyPreviewMailboxImport(draftWrap, args),
    mutating: false,
    core: false,
    mcp: true,
    verb: { key: 'studio_mail_import.act_preview_mailbox_import', en: 'Previewed a mail file import' },
};
