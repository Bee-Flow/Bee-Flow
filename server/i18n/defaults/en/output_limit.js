// @typecheck strict
// English GUI defaults — namespace "output_limit": every key whose part before the first "." is "output_limit".
// Merged into GUI_DEFAULTS by ./index.js. The frontend copy (agent-hub/src/i18n/en-defaults.js)
// is GENERATED from these files: after an edit, run `node scripts/gen-i18n-defaults.mjs`.
// How long an AI answer may be: the output-token cap of a model tier (empty is the model's maximum)
// and the notice under a chat answer that stopped at that cap.
module.exports = {
    "output_limit.continue": "Continue",
    "output_limit.cut_off": "This answer stopped at the length limit.",
    "output_limit.max_hint": "Empty = model maximum. Default: {n}.",
    "output_limit.max_hint_known": "Empty = model maximum ({max} for this model). Default: {n}.",
    "output_limit.max_placeholder": "Model maximum",
};
