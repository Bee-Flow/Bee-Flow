// @typecheck strict
'use strict';
// Add or replace a measure of the data model (builderTools/measureTools.mts).
module.exports = {
    name: 'app_upsert_measure',
    since: 4,
    description: 'Add a measure to the data model, or replace the one with the same id or key: a number defined once that stats, charts and app_query_measures read alike. '
        + 'A base measure: { key, name?, table, agg: { fn, field? | expr? }, where?, dateField?, grain?, format? } with fn count, sum, avg, min, max, p50, p90, countDistinct, '
        + 'or last / first with agg.orderBy and agg.per (the latest row per key, summed: a stock, a balance). expr is a row expression over the table\'s fields ("amount - coalesce(discount, 0)"). '
        + 'A where clause is { field | path, op, value }; a path follows single relations ("customer.region"). '
        + 'A calculation: { key, name?, calc: "(revenue - cost) / revenue", params?: [{ name, type: "number", default }] } over other measures; a division by zero is empty. '
        + 'Time variants are switches on the measure: variants: ["lastYear", "monthToDate", "yearToDate", "changeLastYearPct", "last12Months"] (they need the app\'s calendar and a dateField); '
        + 'each is a figure a binding reads as { measure, time: "lastYear" } ("Revenue, last year"). A version of a measure (the same with an extra condition) has versionOf: <its key> and follows its variants. '
        + 'A measure never reads a raw or linked table; a role that may not read a field it reads does not see it. The data model shape is in app_inspect_catalog { family: "modelOptions" }.',
    schema: {
        type: 'object',
        properties: { measure: { type: 'object', description: 'The measure: a base measure or a calculation, as described.' } },
        required: ['measure'],
    },
    apply: (/** @type {Parameters<typeof import('../measureTools.mts').applyUpsertMeasure>[0]} */ draftWrap, /** @type {unknown} */ args) => require('../measureTools.mts').applyUpsertMeasure(draftWrap, args),
    mutating: true,
    dataModel: true,
    // Its save passes the same upsert to persistDataModel as the rebase (measureTools.mts).
    rebase: true,
    core: false,
    mcp: true,
    verb: { key: 'studio_measures.act_upsert_measure', en: 'Saved a measure' },
};
