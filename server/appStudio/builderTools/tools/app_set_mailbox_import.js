// @typecheck strict
'use strict';
// A mailbox connector that imports attached spreadsheets into an app table. Logic in ../mailboxImportTool.mts.
const { MAILBOX_IMPORT_SCHEMA } = require('../mailboxImportSchema.js');

module.exports = {
    name: 'app_set_mailbox_import',
    since: 3,
    description: 'Make the app read the files attached to incoming mail (Excel .xlsx/.xls, .csv, .tsv, .json) into one of its tables. '
        + 'Pass connectorId to add the import to an existing mailbox connector (app_list_connectors), or leave it out to create a new mailbox connector: '
        + 'it reads the owner\'s own mailbox (mailbox.mode "personal") or a shared one they have access to (mode "shared" with mailbox.address), in mailbox.folder (default inbox), '
        + 'optionally narrowed by mailbox.query (e.g. label:orders). A new connector gets its own "Mail" table for the messages, keeps no mail bodies and keeps the mail 30 days. '
        + 'tableId is the table the ROWS go into. Or pass createTable: true (no tableId) to create the table app_preview_mailbox_import proposed from the newest matching file: one field per column with the detected type, '
        + 'adjusted with tableName, columnKinds, columnNames and skipColumns. Columns land on fields by name (case and punctuation ignored); '
        + 'name the others in columns { "<field key>": "<column in the file>" }. Columns no field takes are ignored. sheet picks a worksheet (name, or position from 1; default the first), '
        + 'headerRow the row with the column names (default 1), nameContains only files whose name holds that text, fileNameField a text field that gets the file name. '
        + 'matchOn names the field(s) that identify a row: then a file that comes again (a weekly price list) updates the rows it already brought instead of adding them twice; removeMissing: true also removes rows the new file no longer has. '
        + 'Every new mail is imported once, on the sync after it arrives (the first sync takes the last 7 days); a file that cannot be read is skipped and reported, and can be imported again from the import log. '
        + 'ALWAYS call app_preview_mailbox_import with the same arguments first and show the person the rows it returns. off: true switches the import off. Only the app owner can use this.',
    schema: MAILBOX_IMPORT_SCHEMA,
    apply: (/** @type {Record<string, unknown>} */ draftWrap, /** @type {Record<string, unknown>} */ args) => require('../mailboxImportTool.mts').applySetMailboxImport(draftWrap, args),
    mutating: true,
    dataModel: true,
    // Its save passes rebaseFor(plan) to persistDataModel (mailboxImportTool.mts).
    rebase: true,
    core: false,
    mcp: true,
    verb: { key: 'studio_mail_import.act_set_mailbox_import', en: 'Set up a mail file import' },
};
