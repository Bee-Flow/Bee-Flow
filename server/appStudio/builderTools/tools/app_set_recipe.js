// @typecheck strict
'use strict';
// Save the steps of a model table, or make a model table from a raw table (warehouse/recipeTools.mts).
module.exports = {
    name: 'app_set_recipe',
    since: 4,
    description: 'Save the steps of a model table (steps replaces all its steps, the first is { from: "<raw table id>" }), or make a new model table from a raw table (from, name?, steps?). '
        + 'To change one or a few steps, send patch instead of steps: [{ op: "add", after: N, step } | { op: "change", at: N, step } | { op: "remove", at: N } | { op: "move", at: N, to: M }], steps counted from 1; the server applies it to the saved steps. '
        + 'The user confirms it in the chat first (a card shows it; when the call comes back "Not applied yet", end your turn); a new model table starts with the owner alone, and who else reads a table is set in its panel, never here. '
        + 'The steps are checked like the query editor checks them; the table is refreshed in the background afterwards. Look first with app_preview_recipe. A step that filters, joins, de-duplicates or groups on a personal column is refused. Only the owner of the app uses it; it is refused over MCP, where nobody can confirm.',
    schema: {
        type: 'object',
        properties: {
            tableId: { type: 'string', description: 'The id of the model table whose steps change.' },
            from: { type: 'string', description: 'The id of a raw table: make a new model table from it.' },
            name: { type: 'string', description: 'The name of the new model table (with from).' },
            steps: { type: 'array', items: { type: 'object' }, description: 'The steps of the recipe, in order.' },
            patch: {
                type: 'array',
                description: 'Instead of steps: the operations on the saved steps of tableId, in order (steps counted from 1).',
                items: {
                    type: 'object',
                    properties: {
                        op: { type: 'string', enum: ['add', 'change', 'remove', 'move'] },
                        after: { type: 'integer', description: 'add: the step to add it after.' },
                        at: { type: 'integer', description: 'change, remove, move: the step.' },
                        to: { type: 'integer', description: 'move: where the step goes.' },
                        step: { type: 'object', description: 'add, change: the step, an object with one key (its kind).' },
                    },
                    required: ['op'],
                },
            },
            keep: { type: 'array', items: { type: 'string' }, description: 'The columns the table keeps (default all of them).' },
        },
    },
    apply: (/** @type {Parameters<typeof import('../../warehouse/recipeTools.mts').setRecipeTool>[0]} */ draftWrap, /** @type {unknown} */ args) => require('../../warehouse/recipeTools.mts').setRecipeTool(draftWrap, args),
    mutating: true,
    dataModel: true,
    rebase: true,
    core: false,
    mcp: true,
    verb: { key: 'studio_query.act_set_recipe', en: 'Saved the steps of a table' },
};
