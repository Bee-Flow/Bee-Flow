// @typecheck strict
'use strict';
// "Make this a model", read-only: the things in a flat model table found from its rows (warehouse/modelPlanTools.mts).
module.exports = {
    name: 'app_model_shape',
    since: 4,
    description: 'Read which columns of a flat model table decide which, counted over its rows. Saves nothing, returns no row values. '
        + 'Answers { shape }: what one row is, each thing (its key, values and columns, rows that disagree or lack a key), the main date.',
    schema: {
        type: 'object',
        properties: { tableId: { type: 'string' } },
        required: ['tableId'],
    },
    apply: (/** @type {Parameters<typeof import('../../warehouse/modelPlanTools.mts').modelShapeTool>[0]} */ draftWrap, /** @type {unknown} */ args) => require('../../warehouse/modelPlanTools.mts').modelShapeTool(draftWrap, args),
    mutating: false,
    core: false,
    mcp: true,
    verb: { key: 'studio_model.act_shape', en: 'Looked at what the table is made of' },
};
