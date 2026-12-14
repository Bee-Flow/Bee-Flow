// @typecheck strict
'use strict';
// Write the test data of the app: rows per table and personas (appTests/testData.mts), never a row of the app.
module.exports = {
    name: 'app_upsert_test_data',
    since: 3,
    description: 'Write test data of this app: the rows its tests start from, per table ({ "<table>": [ { field: value, $key?, $by? } ] }, replacing the rows of that table in the set), and/or the personas a test acts as ([{ key, label?, role | groups, attrs? }]; a role or groups, never the owner). Write synthetic data from the data model only, never a real person. $key names a row: a test reads rows.<table>.<key> and points at it with { "$ref": "<table>.<key>" }; $by: "persona:<key>" makes the row that persona\'s own. A date may be relative: @today, @today+3d, @monthEnd, @now-2h. The test data lives in the test copy of the app, never in the app.',
    schema: {
        type: 'object',
        properties: {
            set: { type: 'string', description: 'The set of test data (default "default").' },
            rows: { type: 'object', description: 'Rows per table: { "<table id or key>": [ { field: value } ] }.' },
            personas: { type: 'array', items: { type: 'object' }, description: 'The personas of the set: [{ key, label?, role?, groups?, attrs? }].' },
        },
    },
    apply: (/** @type {unknown} */ draftWrap, /** @type {unknown} */ args) => require('../runTools.mts').builderUpsertTestData(draftWrap, args),
    mutating: false,
    core: false,
    mcp: false,
    verb: { key: 'studio_tests.act_upsert_test_data', en: 'Wrote test data' },
};
