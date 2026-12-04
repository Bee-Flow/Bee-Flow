// @typecheck strict
// English GUI defaults — namespace "chat_flow": every key whose part before the first "." is "chat_flow".
// Merged into GUI_DEFAULTS by ./index.js. The frontend copy (agent-hub/src/i18n/en-defaults.js)
// is GENERATED from these files: after an edit, run `npm run i18n:gen`.
module.exports = {
    "chat_flow.approvals_scope": "Whose approvals",
    "chat_flow.stopped": "Stopped",
    "chat_flow.continue": "Continue",
    "chat_flow.continue_prompt": "Please continue where you stopped.",
    "chat_flow.answered_by": "The AI model that wrote this answer",
    "chat_flow.tok_label_hidden": "{count} hidden from the AI",
    "chat_flow.tok_label_put_back": "{count} put back",
    "chat_flow.tok_why_protected": "This chat holds personal details, such as a name, that the AI model only sees as a placeholder. You always see the real value.",
    "chat_flow.tok_why_redacted": "Bee replaced personal details in your message with a placeholder before it went to the AI model, and put the real value back in the answer.",
    "chat_flow.tok_why_restored": "The AI model wrote placeholders in this answer. Bee put the real values back before showing it.",
    "chat_flow.tok_noun_restored": "restored",
    "chat_flow.tok_noun_protected": "protected",
    "chat_flow.tok_noun_redacted": "redacted",
    "chat_flow.tok_hint_restored": "Tokens from earlier turns appeared in this reply and were restored to real values before display",
    "chat_flow.tok_hint_protected": "Privacy is active for this conversation: tokens from earlier turns are protected in the vault",
    "chat_flow.tok_hint_redacted": "Sensitive data was tokenised on the outbound prompt and restored on the response",
    "chat_flow.tool_document_read": "Read the document",
    "chat_flow.tool_document_write": "Wrote the document",
    "chat_flow.tool_document_edit": "Edited the document",
    "chat_flow.tool_document_download": "Prepared the document for download",
    "chat_flow.tool_document_add_to_project": "Added the document to the project",
    "chat_flow.tool_sheet_find": "Searched the spreadsheet",
    "chat_flow.tool_sheet_replace": "Replaced values in the spreadsheet",
    "chat_flow.tool_sheet_replace_dry_run": "Checked what to replace in the spreadsheet",
    "chat_flow.tool_sheet_query": "Read rows of the spreadsheet",
    "chat_flow.tool_sheet_evaluate": "Calculated in the spreadsheet",
    "chat_flow.tool_sheet_fill_formula": "Filled a formula in the spreadsheet",
    "chat_flow.tool_sheet_create_pivot": "Made a summary table in the spreadsheet",
};
