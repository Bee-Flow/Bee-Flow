// @typecheck strict
'use strict';
// A source and its raw table, saved as a draft (warehouse/sourceTools.mts).
module.exports = {
    name: 'app_upsert_source',
    since: 4,
    description: 'Add or change a SOURCE: a connector that loads a raw table, with that table. It is saved as a DRAFT: it loads nothing until the owner confirms it in the Sources tab, and the user confirms the save in the chat. '
        + 'You never handle credentials: a REST source names a saved connection (app_list_saved_connections) in connection.credentialProvider; without one the answer is "a connection is needed". '
        + '{ sourceId? (to change one), name?, kind: "rest" | "integration_tool" | "file" | "database" | "push" (new only), connection: rest { url, method?, rowsPath?, nextPagePath?, params?, credentialProvider?, authHeader? } | integration_tool { integrationId, tool, fixedArgs?, rowsPath? } | file { attachmentId, format: "csv" | "xlsx", sheet?, headerRow (1 = the first row names the columns, 0 = none), skipRows } | database { engine: "postgres" | "firebird", connection (the id of a saved database connection of the owner; Firebird: leave it out), schema?, relation (a table or view), columns: [names] } | push {} (another system sends the rows to an address the owner makes in the Sources tab; load.strategy "push" with load.version { field, kind: "number" | "timestamp" | "text" } says which copy of a row is newer). A database source is read-only and never takes a query: only the table or view and its columns. '
        + 'table: { key, name?, fields: [{ key, name?, type }], subjectFields? } (the raw table), load: { strategy: "full" | "incremental" | "append" | "push", key: [<field keys>], cursor?, paging?, deletes?: "none" | "reconcile" | "tombstoneField", tombstone?, schedule?: { everyMinutes }, freshness?: { targetMinutes }, version?, formats?: { <field key>: { date?: "dmy" | "mdy" | "ymd", decimal?: "," | "." } } }, dryRun? }. '
        + 'formats: how a column writes its dates and numbers when that is not the plain way ("10-01-2026" day first is { date: "dmy" }, "6588,83" is { decimal: "," }): copy the `format` app_inspect_source gives a column, or every row of that column is refused. '
        + 'dryRun: true checks it and shows what would be saved. Call app_inspect_source first; after saving, try it with app_run_data_job { mode: "trial" }.',
    schema: {
        type: 'object',
        properties: {
            sourceId: { type: 'string', description: 'The conn_… id of the source to change; leave it out to add one.' },
            name: { type: 'string' },
            kind: { type: 'string', enum: ['rest', 'integration_tool', 'file', 'database', 'push'] },
            connection: { type: 'object', description: 'Where the rows come from, per kind (see the description). Never a credential.' },
            table: { type: 'object', description: 'The raw table: { key, name?, fields: [{ key, name?, type }], subjectFields? }.' },
            load: { type: 'object', description: 'The load block: { strategy, key, cursor?, paging?, deletes?, tombstone?, schedule?, formats? }; the target is set for you. formats: { <field key>: the format app_inspect_source gave that column }.' },
            dryRun: { type: 'boolean', description: 'true: check and show, save nothing.' },
        },
        required: ['load'],
    },
    apply: (/** @type {Parameters<typeof import('../../warehouse/sourceTools.mts').upsertSourceTool>[0]} */ draftWrap, /** @type {unknown} */ args) => require('../../warehouse/sourceTools.mts').upsertSourceTool(draftWrap, args),
    mutating: true,
    dataModel: true,
    // Its save passes the same upsert, applied again on the newer model, as the rebase (sourceTools.mts planUpsert).
    rebase: true,
    core: false,
    mcp: true,
    verb: { key: 'studio_warehouse.act_upsert_source', en: 'Saved a source' },
};
