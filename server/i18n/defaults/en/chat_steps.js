// @typecheck strict
// English GUI defaults — namespace "chat_steps": every key whose part before the first "." is "chat_steps".
// Merged into GUI_DEFAULTS by ./index.js. The frontend copy (agent-hub/src/i18n/en-defaults.js)
// is GENERATED from these files: after an edit, run `node scripts/gen-i18n-defaults.mjs`.
// The steps of an answer in the chat (what the assistant looked up or did), said in words: the header of the list,
// what a step was asked and what came back, and the way to the technical details.
module.exports = {
    "chat_steps.and_more": "and {count} more",
    "chat_steps.arg.file": "File",
    "chat_steps.arg.max_results": "Number of results",
    "chat_steps.arg.pages": "Pages",
    "chat_steps.arg.prompt": "Request",
    "chat_steps.arg.query": "Search terms",
    "chat_steps.arg.subject": "Subject",
    "chat_steps.arg.title": "Title",
    "chat_steps.arg.to": "To",
    "chat_steps.arg.url": "Address",
    "chat_steps.came_back": "What came back",
    "chat_steps.count_one": "1 step",
    "chat_steps.count_other": "{count} steps",
    "chat_steps.technical": "Technical details",
    "chat_steps.title": "Steps taken",
};
