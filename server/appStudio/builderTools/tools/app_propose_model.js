// @typecheck strict
'use strict';
// "Make this a model" as a proposal the user applies from a card (warehouse/modelPlanTools.mts).
module.exports = {
    name: 'app_propose_model',
    since: 4,
    description: 'Propose splitting the things of app_model_shape off a flat model table into tables of their own, linked by their key. Saves nothing: '
        + 'the user applies or dismisses the proposal from a card. keys: the things to split (default all); names: { "<key>": "Customer" }.',
    schema: {
        type: 'object',
        properties: {
            tableId: { type: 'string' },
            keys: { type: 'array', items: { type: 'string' } },
            names: { type: 'object' },
        },
        required: ['tableId'],
    },
    apply: (/** @type {Parameters<typeof import('../../warehouse/modelPlanTools.mts').proposeModelTool>[0]} */ draftWrap, /** @type {unknown} */ args) => require('../../warehouse/modelPlanTools.mts').proposeModelTool(draftWrap, args),
    mutating: false,
    core: false,
    // The proposal is a card in the product's chat: over MCP there is no card to apply it from.
    mcp: false,
    verb: { key: 'studio_model.act_propose', en: 'Proposed a model' },
};
