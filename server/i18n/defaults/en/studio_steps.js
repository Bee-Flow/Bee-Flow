// @typecheck strict
// English GUI defaults — namespace "studio_steps": every key whose part before the first "." is "studio_steps".
// Merged into GUI_DEFAULTS by ./index.js, which finds this file by itself (no list to edit). The frontend copy
// (agent-hub/src/i18n/en-defaults.js) is GENERATED from these files: after an edit, run `node scripts/gen-i18n-defaults.mjs`.
// Dutch: ../nl/studio_steps.json. The step menu of a model table in six groups, and the step that turns values
// into columns: its form, its sentence and the ways it combines values.
module.exports = {
    "studio_steps.choice.pivot": "Turn values into columns",
    "studio_steps.fn.count": "Count",
    "studio_steps.fn.first": "First",
    "studio_steps.fn.max": "Highest",
    "studio_steps.fn.min": "Lowest",
    "studio_steps.fn.sum": "Total",
    "studio_steps.group.columns": "Columns",
    "studio_steps.group.combine": "Combine",
    "studio_steps.group.model": "Model",
    "studio_steps.group.over_rows": "Over rows",
    "studio_steps.group.reshape": "Reshape",
    "studio_steps.group.rows": "Rows",
    "studio_steps.model.hint": "Split a part into its own table with the button above the rows. Keep the history of a column in its panel: click its name.",
    "studio_steps.model.picture": "Take a picture every day, week or month",
    "studio_steps.pivot.add_value": "Add this value",
    "studio_steps.pivot.by": "One row per",
    "studio_steps.pivot.column": "Column whose values become columns",
    "studio_steps.pivot.fn": "How to combine them",
    "studio_steps.pivot.found": "Found in the preview (at most {n}).",
    "studio_steps.pivot.hint": "One row per chosen column, and a column per chosen value. A value that is not chosen is left out. A table with this step is refreshed whole.",
    "studio_steps.pivot.name": "Name of the column for {value}",
    "studio_steps.pivot.none_found": "The preview shows no values of this column. Type one below.",
    "studio_steps.pivot.typed": "Another value",
    "studio_steps.pivot.value": "Column with the values",
    "studio_steps.pivot.values": "Values that become columns",
    "studio_steps.step.pivot": "Turn the values of {column} into the columns {names}: {fn} of {value}, one row per {by}",
};
