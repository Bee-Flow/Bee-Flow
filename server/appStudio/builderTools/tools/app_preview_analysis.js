// @typecheck strict
'use strict';

const { properties } = require('../analysisSchema');

module.exports = {
    name: 'app_preview_analysis', since: 5,
    description: 'Check a local forecast, value prediction, anomaly scan or plan against permitted records. Returns mapping and numerical diagnostics, no source rows. Use before app_add_analysis when data exists. Runs without a model provider and never edits the app.',
    schema: {
        type: 'object',
        properties,
        required: ['analysis'],
    },
    apply: (/** @type {Parameters<typeof import('../analysisTools.mts').applyAnalysis>[0]} */ draft, /** @type {unknown} */ args) => require('../analysisTools.mts').applyAnalysis(draft, args, false),
    mutating: false, core: false, mcp: true,
    verb: { key: 'studio_analysis.tool_checked', en: 'Checked an analysis' },
};
