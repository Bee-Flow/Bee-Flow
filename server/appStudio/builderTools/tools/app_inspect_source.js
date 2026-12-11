// @typecheck strict
'use strict';
// The first page of a source: columns, profile, key and cursor candidates, personal columns
// (warehouse/sourceReadTools.mts, inspectSource.mts).
module.exports = {
    name: 'app_inspect_source',
    since: 4,
    description: 'Read the first page of a source (at most STUDIO_WH_INSPECT_ROWS rows; nothing is written) and answer { columns: [{ key, type, filled, distinct, keyCandidate, cursorCandidate, personal?, format?, formatAmbiguous? }], keyCandidates, cursorCandidates, personal: the columns classified as personal data, rows: a few sample rows, renamed?: [{ from, to }] }. '
        + 'format: the column writes its dates or numbers another way (day first, a decimal comma): give it in app_upsert_source load.formats { <key>: format }, or every row is refused. formatAmbiguous: the values fit day first and month first (or both decimal signs): ask the user which. renamed: a column named like one the table keeps for itself (id) is read under another key (source_id): use that key. '
        + 'Personal columns come as a profile (kind and counts), never their values. Use it before app_upsert_source to propose the raw table, its key and its cursor.',
    schema: {
        type: 'object',
        properties: { sourceId: { type: 'string', description: 'The conn_… id of the source (app_list_connectors).' } },
        required: ['sourceId'],
    },
    apply: (/** @type {Parameters<typeof import('../../warehouse/sourceReadTools.mts').inspectSourceTool>[0]} */ draftWrap, /** @type {unknown} */ args) => require('../../warehouse/sourceReadTools.mts').inspectSourceTool(draftWrap, args),
    mutating: false,
    core: false,
    mcp: true,
    verb: { key: 'studio_warehouse.act_inspect_source', en: 'Inspected a source' },
};
