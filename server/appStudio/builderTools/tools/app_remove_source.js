// @typecheck strict
'use strict';
// A source and its raw table go (warehouse/sourceTools.mts).
module.exports = {
    name: 'app_remove_source',
    since: 4,
    description: 'Remove a source and its raw table, with the rows it loaded; its queued loads are cancelled. The user confirms it in the chat first (the card names the rows). Refused, with the places listed, while a relation, a dataset or a measure reads the raw table.',
    schema: {
        type: 'object',
        properties: { sourceId: { type: 'string', description: 'The conn_… id of the source.' } },
        required: ['sourceId'],
    },
    apply: (/** @type {Parameters<typeof import('../../warehouse/sourceTools.mts').removeSourceTool>[0]} */ draftWrap, /** @type {unknown} */ args) => require('../../warehouse/sourceTools.mts').removeSourceTool(draftWrap, args),
    mutating: true,
    dataModel: true,
    // Its save passes the same removal as the rebase (sourceTools.mts planRemove).
    rebase: true,
    core: false,
    mcp: true,
    verb: { key: 'studio_warehouse.act_remove_source', en: 'Removed a source' },
};
