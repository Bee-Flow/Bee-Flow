// @typecheck strict
// English GUI defaults — namespace "studio_data_receipt": every key whose part before the first "." is "studio_data_receipt".
// Merged into GUI_DEFAULTS by ./index.js, which finds this file by itself (no list to edit). The frontend copy
// (agent-hub/src/i18n/en-defaults.js) is GENERATED from these files: after an edit, run `node scripts/gen-i18n-defaults.mjs`.
// Dutch: ../nl/studio_data_receipt.json. The line under an answer of the App Studio assistant in the Data area: what the
// answer used (tokens read and written, time).
module.exports = {
    'studio_data_receipt.line': '{input} in · {output} out · {seconds} s',
    'studio_data_receipt.detail': 'Tokens read: {input}, of which {cached} from the cache. Tokens written: {output}. Tool calls: {calls}. Time: {seconds} seconds.',
};
