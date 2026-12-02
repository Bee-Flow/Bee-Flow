// @typecheck strict
// English GUI defaults — namespace "office_word": every key whose part before the first "." is "office_word".
// Merged into GUI_DEFAULTS by ./index.js. The frontend copy (agent-hub/src/i18n/en-defaults.js)
// is GENERATED from these files: after an edit, run `node scripts/gen-i18n-defaults.mjs`.
module.exports = {
    // The chat's activity row when the AI tidies up the styles of a Word file the person gave it (styles, direct formatting).
    "office_word.step_tidy_done": "Tidied up {name}",
    "office_word.step_tidy_doing": "Tidying up {name}",
    // The same row when the change is the page size, orientation or margins of a Word file.
    "office_word.step_page_done": "Changed the page setup of {name}",
    "office_word.step_page_doing": "Changing the page setup of {name}",
    // The same row when the change is the look of the tables in a Word file.
    "office_word.step_tables_done": "Restyled the tables in {name}",
    "office_word.step_tables_doing": "Restyling the tables in {name}",
};
