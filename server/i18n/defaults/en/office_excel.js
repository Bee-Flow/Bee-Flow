// @typecheck strict
// English GUI defaults — namespace "office_excel": every key whose part before the first "." is "office_excel".
// Merged into GUI_DEFAULTS by ./index.js. The frontend copy (agent-hub/src/i18n/en-defaults.js)
// is GENERATED from these files: after an edit, run `node scripts/gen-i18n-defaults.mjs`.
module.exports = {
    // The chat's activity row when the AI changes a workbook the person gave it (office_edit), by what the change does.
    "office_excel.step_cells_done": "Filled in cells in {name}",
    "office_excel.step_cells_doing": "Filling in cells in {name}",
    "office_excel.step_rows_done": "Added rows to {name}",
    "office_excel.step_rows_doing": "Adding rows to {name}",
    "office_excel.step_sheets_done": "Updated the sheets of {name}",
    "office_excel.step_sheets_doing": "Updating the sheets of {name}",
    "office_excel.step_highlight_done": "Highlighted values in {name}",
    "office_excel.step_highlight_doing": "Highlighting values in {name}",
    "office_excel.step_chart_done": "Added a chart to {name}",
    "office_excel.step_chart_doing": "Adding a chart to {name}",
};
