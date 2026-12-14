// @typecheck strict
// English GUI defaults — namespace "studio_validate": every key whose part before the first "." is "studio_validate".
// Merged into GUI_DEFAULTS by ./index.js, which finds this file by itself (no list to edit). The frontend copy
// (agent-hub/src/i18n/en-defaults.js) is GENERATED from these files: after an edit, run `node scripts/gen-i18n-defaults.mjs`.
// Dutch: ../nl/studio_validate.json. App Studio's checks of an app, as a person reads them in the save and publication
// lists (the finding's `msg`); the English `message` beside it is for the AI builder.
module.exports = {
    'studio_validate.unknown_field': 'This refers to the field “{field}”, which the table “{table}” does not have. Its fields: {fields}.',
};
