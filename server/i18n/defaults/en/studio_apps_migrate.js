// @typecheck strict
// English GUI defaults — namespace "studio_apps_migrate": every key whose part before the first "." is "studio_apps_migrate".
// Merged into GUI_DEFAULTS by ./index.js, which finds this file by itself (no list to edit). The frontend copy
// (agent-hub/src/i18n/en-defaults.js) is GENERATED from these files: after an edit, run `node scripts/gen-i18n-defaults.mjs`.
// Dutch: ../nl/studio_apps_migrate.json. App Studio data model: why the database refused a change to a table that
// holds rows (a stored computed field that still reads a column, a function it does not have, an index in the way).
module.exports = {
    'studio_apps_migrate.dependent_computed': '{field}: a stored computed field still reads this column, so it cannot be changed or removed. Nothing was saved.',
    'studio_apps_migrate.dependent_computed_named': '{field}: the stored computed fields {fields} still read this column. Change or remove them in the same save. Nothing was saved.',
    'studio_apps_migrate.generated_chain': '{field}: this database does not let a stored computed field read another stored computed field. Nothing was saved.',
    'studio_apps_migrate.generated_chain_named': '{field}: this database does not let a stored computed field read another one ({fields}). Nothing was saved.',
    'studio_apps_migrate.unknown_function': '{field}: the expression calls a function this database does not have. Nothing was saved.',
    'studio_apps_migrate.not_deterministic': '{field}: a stored computed field may only use functions that always give the same answer for the same row. Nothing was saved.',
    'studio_apps_migrate.indexed_column': '{field}: an index outside the data model still uses this column. Nothing was saved.',
    'studio_apps_migrate.timeout': '{field}: the change took longer than the database allows. Nothing was saved.',
};
