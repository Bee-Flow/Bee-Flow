// @typecheck strict
'use strict';
// A trial of a source, a real load, or its last runs (warehouse/sourceReadTools.mts).
module.exports = {
    name: 'app_run_data_job',
    since: 4,
    description: 'mode "trial" (default): read the first page of a source and map it as a load would, writing nothing; answers { trial: { read, rows, rejected, rejects: [{ field, reason, count }], missingKey }, rows: a few mapped rows (personal columns as a profile) }. '
        + 'mode "run": a real load in the background (the user confirms it in the chat; the source must be confirmed by the owner in the Sources tab). status: true: the source\'s last runs. Follow a run with app_list_data_runs.',
    schema: {
        type: 'object',
        properties: {
            sourceId: { type: 'string', description: 'The conn_… id of the source.' },
            mode: { type: 'string', enum: ['trial', 'run'] },
            status: { type: 'boolean', description: 'true: start nothing, answer the last runs.' },
        },
        required: ['sourceId'],
    },
    apply: (/** @type {Parameters<typeof import('../../warehouse/sourceReadTools.mts').runDataJobTool>[0]} */ draftWrap, /** @type {unknown} */ args) => require('../../warehouse/sourceReadTools.mts').runDataJobTool(draftWrap, args),
    mutating: true,
    dataModel: true,
    // It reads the definition and queues a load that writes rows, never the definition.
    rowsOnly: true,
    rebaseExempt: 'rows',
    core: false,
    mcp: true,
    verb: { key: 'studio_warehouse.act_run_data_job', en: 'Loaded or tested a source' },
};
