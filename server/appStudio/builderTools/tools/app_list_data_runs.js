// @typecheck strict
'use strict';
// The run log of the app's data: load runs and derive jobs (warehouse/sourceReadTools.mts).
module.exports = {
    name: 'app_list_data_runs',
    since: 4,
    description: 'The run log of the app\'s data, newest first: runs: the load runs of its sources [{ jobId, sourceId, tableId, status, trigger, rowsIn, inserted, updated, deleted, rejected, errorCode?, error?, startedAt, endedAt, durationMs }], jobs: the derive runs over its tables, behind: tables whose derived values wait. { sourceId?, tableId?, limit? (default 20, at most 50) }. app_list_table_jobs is its older name.',
    schema: {
        type: 'object',
        properties: {
            sourceId: { type: 'string', description: 'Only the runs of this source.' },
            tableId: { type: 'string', description: 'Only the runs and jobs of this table.' },
            limit: { type: 'integer', description: 'Load runs to list (default 20, at most 50).' },
        },
    },
    apply: (/** @type {Parameters<typeof import('../../warehouse/sourceReadTools.mts').listDataRunsTool>[0]} */ draftWrap, /** @type {unknown} */ args) => require('../../warehouse/sourceReadTools.mts').listDataRunsTool(draftWrap, args),
    mutating: false,
    core: false,
    mcp: true,
    verb: { key: 'studio_warehouse.act_list_data_runs', en: 'Looked at the loads of the sources' },
};
