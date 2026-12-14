// @typecheck strict
'use strict';
// The columns, a few rows and the profile of a model table's recipe after a step (warehouse/recipeTools.mts).
module.exports = {
    name: 'app_preview_recipe',
    since: 4,
    description: 'Look at what the steps of a model table make, as the owner, without saving anything: answers { columns: [{ key, type, personal? }], rows (a few, personal columns left out and counted in personalColumns), truncated, profile: { rows, truncated, columns: [{ key, type, filled, empty, distinct, min, max, top }] } (a personal column carries its counts only), errors? } after step upTo (default: the last). '
        + 'Give the model table (tableId: its saved steps) and/or steps you propose (not saved yet; a list of one-key objects, the first { from: "<raw table id>" }). '
        + 'The step kinds and the formula functions of the recipe language are in app_inspect_catalog and topic:warehouse. A step that filters, joins, de-duplicates or groups on a personal column is refused. Only the owner of the app uses it.',
    schema: {
        type: 'object',
        properties: {
            tableId: { type: 'string', description: 'The id of a model table: its saved steps are used unless steps is given.' },
            steps: { type: 'array', items: { type: 'object' }, description: 'Steps to look at instead of the saved ones (not saved).' },
            upTo: { type: 'integer', description: 'The step (from 0) to look after; default the last.' },
            limit: { type: 'integer', description: 'Rows to show (at most the installation\'s cap for rows the AI reads).' },
        },
    },
    apply: (/** @type {Parameters<typeof import('../../warehouse/recipeTools.mts').previewRecipeTool>[0]} */ draftWrap, /** @type {unknown} */ args) => require('../../warehouse/recipeTools.mts').previewRecipeTool(draftWrap, args),
    mutating: false,
    core: false,
    mcp: true,
    verb: { key: 'studio_query.act_preview_recipe', en: 'Looked at the steps of a table' },
};
