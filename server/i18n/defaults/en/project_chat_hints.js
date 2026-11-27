// @typecheck strict
// English GUI defaults — namespace "project_chat_hints": every key whose part before the first "." is "project_chat_hints".
// Merged into GUI_DEFAULTS by ./index.js, which finds this file by itself (no list to edit). The frontend copy
// (agent-hub/src/i18n/en-defaults.js) is GENERATED from these files: after an edit, run `node scripts/gen-i18n-defaults.mjs`.
// Dutch: ../nl/project_chat_hints.json. What a team chat says when the AI did not answer: the hint for a question that
// did not ask it (with "Ask AI about this"), and the stored notice of an ask that failed or was stopped.
module.exports = {
    "project_chat_hints.only_when_asked": "The AI only answers when you ask it.",
    "project_chat_hints.ask_ai": "Ask AI about this",
    "project_chat_hints.ask_failed": "Could not ask the AI. Try again.",
    "project_chat_hints.notice_failed": "The AI could not answer this message.",
    "project_chat_hints.notice_blocked": "Privacy protection stopped the AI from answering this message.",
};
