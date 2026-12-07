// @typecheck strict
// English GUI defaults — namespace "chat_turn_answer": every key whose part before the first "." is "chat_turn_answer".
// Merged into GUI_DEFAULTS by ./index.js. The frontend copy (agent-hub/src/i18n/en-defaults.js)
// is GENERATED from these files: after an edit, run `node scripts/gen-i18n-defaults.mjs`.
// Lines the server writes into a chat answer when the model wrote none (usecases/ai/directChat/emptyAnswer.mts).
module.exports = {
    "chat_turn_answer.version_ready": "Version {version} of {name} is ready: it is the card below this answer.",
    "chat_turn_answer.versions_ready": "New versions are ready: {list}. They are the cards below this answer.",
    "chat_turn_answer.version_item": "version {version} of {name}",
    "chat_turn_answer.no_answer": "No answer came back this time. Ask again, in other words if you like.",
    "chat_turn_answer.in_notebook": "I wrote the answer in your Notebook: open the Notebook panel to read it.",
    "chat_turn_answer.card_below": "The answer is in the card below.",
};
