// @typecheck strict
'use strict';
// The Speed panel of a model table, compact (warehouse/speedTools.mts).
module.exports = {
    name: 'app_table_speed',
    since: 4,
    description: 'Read how fast a model table answers: { rows, targetMs, stopMs, questions: { asked, cached, slow }, indexes: ["<columns> (<reason>)"], slow: [{ shape, q, asked, slow, p50Ms, done }], proposals: [{ shape, index }], leftAlone: [...] }. '
        + 'q is a question shape in words (the kind of each condition, never a value); done is what the product did about it (an index learned, a proposal, left alone and why). Small indexes are made without asking; use app_propose_speed for a larger change. Only the owner of the app uses it.',
    schema: {
        type: 'object',
        properties: { tableId: { type: 'string', description: 'The id of the model table.' } },
        required: ['tableId'],
    },
    apply: (/** @type {Parameters<typeof import('../../warehouse/speedTools.mts').speedTool>[0]} */ draftWrap, /** @type {unknown} */ args) => require('../../warehouse/speedTools.mts').speedTool(draftWrap, args),
    mutating: false,
    core: false,
    mcp: true,
    verb: { key: 'studio_speed.act_read', en: 'Looked at the speed of a table' },
};
