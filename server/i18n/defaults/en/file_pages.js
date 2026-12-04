// @typecheck strict
// English GUI defaults — namespace "file_pages": every key whose part before the first "." is "file_pages".
// Merged into GUI_DEFAULTS by ./index.js. The frontend copy (agent-hub/src/i18n/en-defaults.js)
// is GENERATED from these files: after an edit, run `node scripts/gen-i18n-defaults.mjs`.
// Why the pages of a file could not be looked at, as the step list beside the chat shows it
// (core/documents/pagePictures/pagesWords.mts).
module.exports = {
    "file_pages.unreadable": "The pages of this file could not be read or drawn.",
    "file_pages.not_drawn": "The pages of this file could not be drawn.",
    "file_pages.too_long": "Drawing the pages of this file took too long.",
    "file_pages.too_large": "Drawing the pages of this file needs more memory than one file may use.",
    "file_pages.no_renderer": "Pages of Word, Excel and PowerPoint files cannot be drawn on this server.",
    "file_pages.converter_failed": "The converter could not draw the pages of this file.",
    "file_pages.not_ready": "The pages of this file were not drawn in time.",
    "file_pages.not_shown": "The pages of this file could not be shown.",
};
