// @typecheck strict
'use strict';

const { properties } = require('../analysisSchema');

module.exports = {
    name: 'app_add_analysis', since: 5,
    description: 'Add local predictive AI, anomaly detection or optimization to the draft. Default: one button and a linked analysis_result on a signed-in page (home or screenId). For custom code choose output "event" to create a returning action only. Omit capacity and supply budgetLabel for an editable budget. Use dynamicInput for a prediction form with one input per feature. No data writes or model calls.',
    schema: {
        type: 'object',
        properties: {
            ...properties, title: { type: 'string', description: 'Short title in the language of the app.' },
            screenId: { type: 'string' }, buttonLabel: { type: 'string' }, budgetLabel: { type: 'string' },
            output: { type: 'string', enum: ['panel', 'event'] },
            dynamicInput: { type: 'boolean', description: 'Make an input form on a panel, or read value.budget or value.inputs for a returning event. Omit fixed capacity or scenario.' },
        },
        required: ['analysis', 'title'],
    },
    apply: (/** @type {Parameters<typeof import('../analysisTools.mts').applyAnalysis>[0]} */ draft, /** @type {unknown} */ args) => require('../analysisTools.mts').applyAnalysis(draft, args, true),
    mutating: true, core: false, mcp: true,
    verb: { key: 'studio_analysis.tool_added', en: 'Added an analysis' },
};
