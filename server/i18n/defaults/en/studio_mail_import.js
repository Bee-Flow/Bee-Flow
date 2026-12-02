// @typecheck strict
// English GUI defaults — namespace "studio_mail_import": every key whose part before the first "." is "studio_mail_import".
// Merged into GUI_DEFAULTS by ./index.js, which finds this file by itself (no list to edit). The frontend copy
// (agent-hub/src/i18n/en-defaults.js) is GENERATED from these files: after an edit, run `node scripts/gen-i18n-defaults.mjs`.
// Dutch: ../nl/studio_mail_import.json. A mailbox connector's file import in App Studio (attached spreadsheets into a
// table), the builder's verbs for app_set_mailbox_import / app_preview_mailbox_import, and the connector texts that name
// only the mail account a person has.
module.exports = {
    "studio_mail_import.act_preview_mailbox_import": "Previewed a mail file import",
    "studio_mail_import.act_set_mailbox_import": "Set up a mail file import",
    "studio_mail_import.choose_table": "Choose a table…",
    "studio_mail_import.column_for": "Column for {field}",
    "studio_mail_import.columns": "Columns",
    "studio_mail_import.columns_hint": "A field takes the column with the same name. Type another column name where the file calls it something else. Columns no field takes are ignored.",
    "studio_mail_import.enable": "Import attached files into a table",
    "studio_mail_import.file_name_field": "Write the file name into",
    "studio_mail_import.file_name_none": "Nowhere",
    "studio_mail_import.file_types": "File types",
    "studio_mail_import.file_types_hint": "None ticked takes them all.",
    "studio_mail_import.header_row": "Header row",
    "studio_mail_import.hint": "Excel, CSV, TSV or JSON files attached to new mail in this folder become rows of the table. Each mail is imported once; a file that cannot be read is skipped.",
    "studio_mail_import.ignored": "Ignored columns: {columns}",
    "studio_mail_import.kind_app_desc": "Pick one of the apps you use, then what it should fetch.",
    "studio_mail_import.kind_mailbox_desc": "Reads mail into a table using the account you signed in to Bee Flow with. Your own inbox, or a shared one you have access to.",
    "studio_mail_import.kind_mailbox_desc_named": "Reads mail into a table using the {provider} account you signed in to Bee Flow with. Your own inbox, or a shared one you have access to.",
    "studio_mail_import.missing": "Not in the file: {columns}",
    "studio_mail_import.name_contains": "Only files whose name contains (optional)",
    "studio_mail_import.preview": "Preview the import",
    "studio_mail_import.preview_failed": "The preview did not work.",
    "studio_mail_import.preview_hint": "Reads the mailbox now and shows the rows the next sync would add. Nothing is written.",
    "studio_mail_import.preview_more": "{n} more not shown.",
    "studio_mail_import.preview_none": "No attached files to import in the recent mail.",
    "studio_mail_import.preview_rows": "{n} rows",
    "studio_mail_import.preview_summary": "Files that would be imported: {n}. Already imported: {done}.",
    "studio_mail_import.problem_provider": "still needs the mail account it reads",
    "studio_mail_import.problem_table": "still needs the table the file rows go into",
    "studio_mail_import.refresh_files": "Attached files: {imported} of {files} imported ({rows} rows).",
    "studio_mail_import.refresh_problem": "{file}: {message}",
    "studio_mail_import.same_name": "same name",
    "studio_mail_import.sheet": "Worksheet (name or number)",
    "studio_mail_import.sheet_placeholder": "the first",
    "studio_mail_import.table": "Rows go into",
    "studio_mail_import.uses_signed_in_account": "Uses the account you signed in to Bee Flow with — there is no separate sign-in here.",
};
