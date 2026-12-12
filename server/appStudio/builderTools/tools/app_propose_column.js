// @typecheck strict
'use strict';
// Check a formula for one more column of a model table on the whole column (warehouse/recipeTools.mts).
module.exports = {
    name: 'app_propose_column',
    since: 4,
    description: 'Propose one more column for a model table as a formula, and check it: the formula goes through the same check and compiler as any step and is counted over the whole column in SQL. Nothing is saved. '
        + 'Answers { proposal: { name, expr, step: { derive: { <name>: <expr> } }, type, rows, filled, empty, capped, examples: { of, confirmed, wrong, unknown } | null }, sample: a few rows of the columns the formula reads and the new one }, or { ok: false, errors } with what is wrong. '
        + 'name is a new column name (lower case letters, digits and _); expr is written in the recipe language (columns by name; text functions split_part, strpos, left, right, lpad, initcap, lower, upper, trim, length, concat; numbers; date parts; CASE). '
        + 'examples ([{ values: { <column>: value }, output }]) are rows the person gave with the result they want: the answer says for how many the formula gives it. A formula that reads a personal column is refused (the owner makes it by hand). '
        + 'Tell the person in one sentence what the column holds; they add it in the query editor, or you save the steps with app_set_recipe after they confirm.',
    schema: {
        type: 'object',
        properties: {
            tableId: { type: 'string', description: 'The id of the model table.' },
            steps: { type: 'array', items: { type: 'object' }, description: 'Steps to add the column after instead of the saved ones (not saved).' },
            upTo: { type: 'integer', description: 'The step (from 0) to add the column after; default the last.' },
            name: { type: 'string', description: 'The name of the new column.' },
            expr: { type: 'string', description: 'The formula of the new column.' },
            examples: {
                type: 'array',
                description: 'Rows with the result the person wants: { values: { <column>: value }, output }. Never for a personal column.',
                items: { type: 'object', properties: { values: { type: 'object' }, output: { type: 'string' } }, required: ['values', 'output'] },
            },
        },
        required: ['name', 'expr'],
    },
    apply: (/** @type {Parameters<typeof import('../../warehouse/recipeTools.mts').proposeColumnTool>[0]} */ draftWrap, /** @type {unknown} */ args) => require('../../warehouse/recipeTools.mts').proposeColumnTool(draftWrap, args),
    mutating: false,
    core: false,
    mcp: true,
    verb: { key: 'studio_query.act_propose_column', en: 'Proposed a new column' },
};
