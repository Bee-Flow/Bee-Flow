// @typecheck strict
// English GUI defaults — namespace "studio_attention": every key whose part before the first "." is "studio_attention".
// Merged into GUI_DEFAULTS by ./index.js, which finds this file by itself (no list to edit). The frontend copy
// (agent-hub/src/i18n/en-defaults.js) is GENERATED from these files: after an edit, run `npm run i18n:gen`.
// Dutch: ../nl/studio_attention.json. The grouped "Needs attention" list on Studio's start page
// (agent-hub components/admin/Studio/attention/): one card per app, with one plain sentence per kind of problem.
module.exports = {
    "studio_attention.app_count": "{count} thing to check",
    "studio_attention.app_count_plural": "{count} things to check",
    "studio_attention.open": "Open",
    "studio_attention.open_app": "Open {name}",
    "studio_attention.reason_action": "A button or automatic step is incomplete or set up wrong.",
    "studio_attention.reason_binding": "A data link points to a table or source that is missing or set up wrong.",
    "studio_attention.reason_data_not_moved": "The data of this app has not been moved to the new database yet.",
    "studio_attention.reason_formula": "A formula contains a mistake.",
    "studio_attention.reason_look": "A screen, a component or a style setting needs a closer look.",
    "studio_attention.reason_other": "Something in this app needs a closer look.",
    "studio_attention.reason_variable": "A variable is set up wrong or is not used.",
    "studio_attention.unnamed_app": "An app without a name",
    "studio_attention.row_named": "{name}: {what}",
};
