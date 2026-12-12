// @typecheck strict
'use strict';
// A proposed index or summary table for a model table, shown in its Speed panel (warehouse/speedTools.mts).
module.exports = {
    name: 'app_propose_speed',
    since: 4,
    description: 'Propose an index or a summary for a model table: nothing is built; the proposal waits in the table\'s Speed panel, where the user applies or dismisses it. Answers { proposal, … }. '
        + 'columns: 1 to 3 column keys, conditions on equality first (the most selective first), then at most one range or sort column. emptyOnly makes the index hold only the rows where that column is empty (empty: true) or filled (empty: false). '
        + 'summary (instead of columns, for totals that read most of a large table): by 0 to 4 column keys to split on, date { column, level: day|week|month|quarter|year }; measures then read it in place of the table. '
        + 'Read app_table_speed first: do not propose what the product already learned or left alone for a reason. Tell the user in one sentence that the proposal waits in the Speed panel.',
    schema: {
        type: 'object',
        properties: {
            tableId: { type: 'string', description: 'The id of the model table.' },
            columns: { type: 'array', items: { type: 'string' }, description: 'The column keys of the index, in order.' },
            emptyOnly: { type: 'object', properties: { column: { type: 'string' }, empty: { type: 'boolean' } }, description: 'Only the rows where this column is empty (or filled).' },
            summary: { type: 'object', properties: { by: { type: 'array', items: { type: 'string' } }, date: { type: 'object', properties: { column: { type: 'string' }, level: { type: 'string' } } } }, description: 'A summary table in place of an index.' },
            why: { type: 'string', description: 'The question it is for, in a few words.' },
        },
        required: ['tableId'],
    },
    apply: (/** @type {Parameters<typeof import('../../warehouse/speedTools.mts').proposeSpeedTool>[0]} */ draftWrap, /** @type {unknown} */ args) => require('../../warehouse/speedTools.mts').proposeSpeedTool(draftWrap, args),
    mutating: false,
    core: false,
    mcp: true,
    verb: { key: 'studio_speed.act_propose', en: 'Proposed an index' },
};
