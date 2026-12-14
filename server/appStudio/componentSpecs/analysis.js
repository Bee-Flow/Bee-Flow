// @typecheck strict
'use strict';

/** Shared by the local analysis steps. Calculations may read a viewer's rows, so no anonymous
 * read. Owner-only MCP runs respect AI masking. No live source in a saved app test. */
const column = (/** @type {string} */ description, required = false) => ({ type: 'string', maxLen: 120, required, description });

/**
 * @param {string} kind
 * @param {Record<string, unknown>} fields
 * @param {string} description
 */
function analysis(kind, fields, description) {
    return {
        kind, since: 6, side: 'server', budget: 'heavy', handler: 'file', childSlots: [], retrySafe: true, noLoop: true,
        policy: { click: 'step', background: 'run', mailboxHook: 'refuse', unattended: 'run', mcpRun: 'run', mcpDryRun: 'mock', public: 'refuse', test: 'mock', egress: 'internal' },
        fields: {
            source: { type: 'binding', required: true, description: 'Records binding (tableId, optional filter and match only) or a static, field or formula binding to an array of objects.' },
            ...fields,
            resultVar: { type: 'string', maxLen: 60, description: 'Variable for the complete result, including inputCount and rows.' },
        },
        description: description + ' Runs locally once per selection, under the viewer’s row and column rules. Use source:{kind:"records",tableId:"…"} with field keys, no paging, up to 5,000 rows. Use a model table for a warehouse source. '
            + 'Show vars.<resultVar> in analysis_result or return the result to app code (returns:true and resultShape:{type:"json"}). Review before writing.',
    };
}

module.exports = { analysis, column };
