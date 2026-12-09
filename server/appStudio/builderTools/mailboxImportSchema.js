// @typecheck strict
'use strict';
// The arguments app_set_mailbox_import and app_preview_mailbox_import share (tools/<name>.js).

const MAILBOX_IMPORT_SCHEMA = {
    type: 'object',
    properties: {
        connectorId: { type: 'string', description: 'An existing mailbox connector (conn_…) to add the import to. Leave out to create a new mailbox connector.' },
        mailbox: {
            type: 'object',
            description: 'Which mail is read. For a new connector; on an existing one only what you pass changes.',
            properties: {
                mode: { type: 'string', enum: ['personal', 'shared'], description: 'personal: the owner\'s own mailbox. shared: a shared mailbox the owner has access to.' },
                address: { type: 'string', description: 'The shared mailbox\'s e-mail address (mode shared only).' },
                folder: { type: 'string', description: 'The folder (Outlook) or label (Gmail) to read, by the name the owner sees: "Orders", "Inbox/Orders" for one inside another. Default inbox.' },
                query: { type: 'string', description: 'Only mail matching this search, e.g. label:orders. Optional.' },
                provider: { type: 'string', enum: ['gmail', 'outlook'], description: 'Only when the owner holds both a Google and a Microsoft account; otherwise their one account is used.' },
                name: { type: 'string', description: 'The connector\'s name. Optional.' },
            },
        },
        tableId: { type: 'string', description: 'The app table (tbl_…) the rows of the files go into. Leave out to preview the newest file and the table it proposes.' },
        createTable: { type: 'boolean', description: 'app_set_mailbox_import only: true creates the table the preview proposed from the newest matching file and imports into it (instead of tableId).' },
        tableName: { type: 'string', description: 'With createTable: the new table\'s name. Default from the file or sheet name.' },
        columnKinds: { type: 'object', description: 'With createTable: { "<column in the file>": "<kind>" } where the detected kind is wrong. Kinds: whole, decimal, amount, percent, date, datetime, yesno, email, url, longtext, text, choice.' },
        columnNames: { type: 'object', description: 'With createTable: { "<column in the file>": "<field name>" } to rename fields.' },
        skipColumns: { type: 'array', items: { type: 'string' }, description: 'With createTable: columns of the file that get no field.' },
        fileTypes: { type: 'array', items: { type: 'string', enum: ['xlsx', 'xls', 'csv', 'tsv', 'json'] }, description: 'Which files to read. Default all of them.' },
        nameContains: { type: 'string', description: 'Only files whose name contains this text (any case). Optional.' },
        sheet: { type: 'string', description: 'The worksheet: its name, or its position from 1 written as digits ("2"). Default the first.' },
        headerRow: { type: 'integer', description: 'The row that holds the column names, from 1. Default 1.' },
        columns: { type: 'object', description: '{ "<field key>": "<column name in the file>" } for fields whose column has another name. Other fields match a column by name.' },
        fileNameField: { type: 'string', description: 'A text field of the table that gets the attachment\'s file name. Optional.' },
        matchOn: { type: 'array', items: { type: 'string' }, description: 'Field keys whose values identify a row (e.g. an article number, or article number + supplier). With it a row whose key is in the table already is updated (only the fields the file fills; unchanged rows are not touched), a new key is added, and nothing is duplicated; a key twice in the file keeps its last row; a row without a key is skipped. Keys compare as text exactly as written ("00000010" is not "10"). With createTable you may name the columns of the file instead. Leave out to add every row.' },
        removeMissing: { type: 'boolean', description: 'true: rows an earlier import of this connector added that the new file no longer has are removed ("the file is the whole list"). Never touches rows people added by hand, and only after a complete read. Default false.' },
        rowFilter: { type: 'string', description: 'Only rows for which this formula (the expression language of a split formula) gives true are imported. It reads row.<column in the file> (row["Net price"] for a name with spaces) and fields.<field key>. Example: pick(row.Description, ["SWITCH", "SOCKET"]) != null. A row the filter fails on is left out and counted. Leave out to import every row.' },
        off: { type: 'boolean', description: 'app_set_mailbox_import only: true switches the file import of connectorId off.' },
    },
};

module.exports = { MAILBOX_IMPORT_SCHEMA };
