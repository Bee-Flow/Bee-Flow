// @typecheck strict
// English GUI defaults — namespace "office_files": every key whose part before the first "." is "office_files".
// Merged into GUI_DEFAULTS by ./index.js. The frontend copy (agent-hub/src/i18n/en-defaults.js)
// is GENERATED from these files: after an edit, run `node scripts/gen-i18n-defaults.mjs`.
module.exports = {
    // The chat's activity row when the AI looks into or changes a file the person gave it (office_inspect / office_edit).
    "office_files.step_inspect_done": "Looked into {name}",
    "office_files.step_inspect_doing": "Looking into {name}",
    "office_files.step_edit_done": "Changed {name}",
    "office_files.step_edit_doing": "Changing {name}",
    "office_files.a_file": "a file",
    // The line under the name on the card of a changed copy.
    "office_files.version_of": "Version {version} of {name}",
    "office_files.made_from": "Made from {name} (version {version})",
};
