// @typecheck strict
'use strict';
// A table's derive rules over the rows it already holds: dry run, try-out of unsaved rules, the
// run itself and its progress. Logic in ../deriveRunTool.mts; the rule shapes are the catalogue's
// tableOption.derive.
module.exports = {
    name: 'app_run_derive',
    since: 3,
    description: 'Run the derive rules of ONE table (table.derive: rules that fill fields of a row from its other fields; table.deriveDetails: rules that fill a details table, one row per row; save them with app_upsert_table { derive, deriveDetails }) over the rows the table already holds. '
        + 'Every write of a row (a form, an action, an import, a connector sync) gets the rules by themselves; this tool is for the rows that were there before the rules, or after you changed them. '
        + 'By default it is a DRY RUN that writes nothing and answers { dryRun: true, rows (looked at), wouldChange, sample: [{ id, before, after }] (target fields only), errors (times a rule gave no value that fits its field), total (rows in the table) }. '
        + 'With `rules` it tries rules that are NOT saved yet in the same way (they are checked like a save; a refusal lists every problem in errors), so you can tune a pattern before saving it; with `destination` { kind: "details", table, link } they are rules for a details table and detailsWouldChange counts its rows. '
        + 'dryRun: false starts the real run of the SAVED rules as a background job and answers at once { jobId, status: "running" }; it works through the table 1000 rows at a time, changes only the target fields of rows whose values differ, fires no record triggers, and one run per table goes at a time. '
        + 'status: true answers the newest run { job: { jobId, status: running|done|failed|interrupted, rows, done, changed, errors, startedAt, endedAt } | null }. '
        + 'Always dry-run first, show the person wouldChange and a few sample rows, and start the real run only when they agree. Only the app owner can use this.',
    schema: {
        type: 'object',
        properties: {
            tableId: { type: 'string', description: 'The tbl_… id of the table whose rules run (app_get_data_model lists them).' },
            dryRun: { type: 'boolean', description: 'Default true: write nothing, answer what a run would change. false starts the real run of the saved rules.' },
            rules: {
                type: 'array',
                description: 'Rules to try INSTEAD of the saved ones, in a dry run only: the same shape as table.derive (app_inspect_catalog { extensions: ["tableOption.derive"] }). Nothing is saved.',
                items: { type: 'object' },
            },
            destination: {
                type: 'object',
                description: 'With rules only: where they write. { kind: "fields" } (default) for fields of this table, { kind: "details", table: <tbl_… id>, link: <fld_… id of its unique single relation field to this table> } for a details table.',
                properties: { kind: { type: 'string', enum: ['fields', 'details'] }, table: { type: 'string' }, link: { type: 'string' } },
                required: ['kind'],
            },
            sample: { type: 'integer', description: 'How many changed rows a dry run shows, 0 to 50 (default 10).' },
            status: { type: 'boolean', description: 'true: start nothing, answer the newest run of this table and how far it is.' },
        },
        required: ['tableId'],
    },
    apply: (/** @type {Record<string, unknown>} */ draftWrap, /** @type {Record<string, unknown>} */ args) => require('../deriveRunTool.mts').applyRunDerive(draftWrap, args),
    mutating: true,
    dataModel: true,
    // It reads the definition and writes rows, never the definition: no draft save after it.
    rowsOnly: true,
    rebaseExempt: 'rows',
    core: false,
    mcp: true,
    verb: { key: 'studio_derive_tool.act_run_derive', en: 'Ran the derive rules' },
};
