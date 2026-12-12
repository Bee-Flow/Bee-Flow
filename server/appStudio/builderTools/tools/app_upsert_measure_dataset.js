// @typecheck strict
'use strict';
// A saved dataset whose rows are a measure query (builderTools/measureDatasetTool.mts).
module.exports = {
    name: 'app_upsert_measure_dataset',
    since: 4,
    description: 'For last year, month to date, year to date, the change against last year or the last 12 months of a measure, switch its variants on with app_upsert_measure (variants) instead; this tool stays for a query those switches do not cover. '
        + 'Create or update a saved dataset that is a measure query, for {kind:"dataset",datasetId} bindings: { name, datasetId?, query: { measures: ["<key>"], by?, filters?, params?, sort?, limit? }, cacheTtlSeconds? }. '
        + 'No tableId: the measures name their table. Omit datasetId to create. The query is the one app_query_measures takes; it is saved only when it reads. '
        + 'params are a calculation\'s parameters, { name: number } or [{ name, default: <number> }]; a binding\'s params override them by name. '
        + 'The answer previews the first 10 rows as the app owner reads them; every viewer reads them under their own access.',
    schema: {
        type: 'object',
        properties: {
            datasetId: { type: 'string', description: 'Existing dataset id to update; omit to create.' },
            name: { type: 'string', description: 'Dataset name (required on create).' },
            query: { type: 'object', description: 'The measure query: { measures, by?, filters?, params?, sort?, limit? }.' },
            cacheTtlSeconds: { type: 'number', description: 'Result cache TTL (default 60).' },
        },
        required: ['query'],
    },
    apply: (/** @type {Parameters<typeof import('../measureDatasetTool.mts').applySaveMeasureDataset>[0]} */ draftWrap, /** @type {unknown} */ args) => require('../measureDatasetTool.mts').applySaveMeasureDataset(draftWrap, args),
    mutating: true,
    dataModel: true,
    // It writes one saved dataset row, as app_upsert_dataset does; the data model is not written.
    rebaseExempt: 'datasets',
    core: false,
    mcp: true,
    verb: { key: 'studio_measures.act_upsert_measure_dataset', en: 'Saved a measure dataset' },
};
