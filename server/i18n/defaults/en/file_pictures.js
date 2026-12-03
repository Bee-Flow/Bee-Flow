// @typecheck strict
// English GUI defaults — namespace "file_pictures": every key whose part before the first "." is "file_pictures".
// Merged into GUI_DEFAULTS by ./index.js. The frontend copy (agent-hub/src/i18n/en-defaults.js)
// is GENERATED from these files: after an edit, run `node scripts/gen-i18n-defaults.mjs`.
module.exports = {
    // The chat's trust row when pages of a file went to the AI as pictures (server: core/documents/pagePictures/trustRow.mts).
    "file_pictures.pages_covered": "Pages shown to the AI with {count} values covered",
    "file_pictures.pages_covered_one": "Pages shown to the AI with 1 value covered",
    "file_pictures.pages_covered_line": "{filename}: page {pages} went to the AI as a picture, with {count} values covered by Privacy Shield",
    "file_pictures.pages_covered_tooltip": "Privacy Shield found the personal data on these pages and covered it before the AI saw them.",
    "file_pictures.pages_not_shown_line": "{count} pages were not shown to the AI, because Privacy Shield could not check them",
};
