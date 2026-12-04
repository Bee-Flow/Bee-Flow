// @typecheck strict
// English GUI defaults — namespace "chat_interrupted": every key whose part before the first "." is "chat_interrupted".
// Merged into GUI_DEFAULTS by ./index.js. The frontend copy (agent-hub/src/i18n/en-defaults.js)
// is GENERATED from these files: after an edit, run `node scripts/gen-i18n-defaults.mjs`.
// The one line a chat answer ends with when its work was done and the answer itself was lost
// (usecases/ai/directChat/interruptedTurn.js interruptedLine).
module.exports = {
    "chat_interrupted.version_ready_connection": "The change is ready as version {version}; then the connection dropped.",
    "chat_interrupted.version_ready": "The change is ready as version {version}; then the answer stopped.",
    "chat_interrupted.steps_done_connection": "The steps above were done; then the connection dropped.",
    "chat_interrupted.steps_done": "The steps above were done; then the answer stopped.",
};
