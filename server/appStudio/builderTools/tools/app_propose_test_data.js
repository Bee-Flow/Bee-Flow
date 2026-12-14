// @typecheck strict
'use strict';
// Edge rows for the test data, from the data model alone; nothing saved (appTests/testData.mts).
module.exports = {
    name: 'app_propose_test_data',
    since: 3,
    description: 'Edge rows for the test data of this app, from the field types of its data model (empty, zero, negative, a long text, diacritics, each choice, month end, a leap day, the days the clocks change), per table, with the fields of each table as the frame for ordinary rows you write yourself. It never reads a row of the app, and nothing is saved: save with app_upsert_test_data.',
    schema: {
        type: 'object',
        properties: {
            tables: { type: 'array', items: { type: 'string' }, description: 'Only these tables (id, key or name); every table when left out.' },
            rows: { type: 'number', description: 'Edge rows per table, 1-20 (default 20).' },
        },
    },
    apply: (/** @type {unknown} */ draftWrap, /** @type {unknown} */ args) => require('../runTools.mts').builderProposeTestData(draftWrap, args),
    mutating: false,
    core: false,
    mcp: false,
    verb: { key: 'studio_tests.act_propose_test_data', en: 'Proposed test data' },
};
