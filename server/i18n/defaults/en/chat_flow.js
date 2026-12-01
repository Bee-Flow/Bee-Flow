// @typecheck strict
// English GUI defaults — namespace "chat_flow": every key whose part before the first "." is "chat_flow".
// Merged into GUI_DEFAULTS by ./index.js. The frontend copy (agent-hub/src/i18n/en-defaults.js)
// is GENERATED from these files: after an edit, run `npm run i18n:gen`.
module.exports = {
    "chat_flow.stopped": "Stopped",
    "chat_flow.continue": "Continue",
    "chat_flow.continue_prompt": "Please continue where you stopped.",
    "chat_flow.retry_depth_heading": "Retry with depth",
    "chat_flow.templates_empty": "No templates yet. Once one is made in your organisation, it shows up here.",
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
};
