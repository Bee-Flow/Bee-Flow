// @typecheck strict
'use strict';
// The numbers of the data model's measures, as the owner reads them (builderTools/measureTools.mts).
module.exports = {
    name: 'app_query_measures',
    since: 4,
    description: 'Read the numbers of the data model\'s measures, as the app owner sees them: { measures: ["<key>"], by?: [{ path } | { date, level }], filters?: [{ field | path, op, value }], params?: { name: number }, sort?: [{ by, dir }], limit? (default 50) }. '
        + 'One row per group of by, a column per measure entry; asOf says when the numbers were computed. Use it to check a measure before a stat or chart binds it. '
        + 'An entry may be { measure, variant: { accumulate?, compare?, as?, toDate? } } or { measure, share, ignore? }; range and topN as in a measures binding. '
        + 'Measures of different tables answer side by side, split by what every table reaches; a split one of them cannot reach is refused with what to split by instead.',
    schema: {
        type: 'object',
        properties: {
            measures: {
                type: 'array',
                items: { anyOf: [{ type: 'string' }, { type: 'object' }] },
                description: 'Measure keys, or { measure: "<key>", variant?: { accumulate: "ytd" | "qtd" | "mtd" | "running" | { rolling: { n, level } }, compare: "previousPeriod" | "previousYear", as: "value" | "change" | "changePct", toDate: true }, share?: "total" | "parent" | "all", ignore?: ["<filter path>"], as?: "<column>" }.',
            },
            range: { description: 'The period read: a relative word (thisMonth, lastMonth, thisQuarter, thisYear, lastYear, thisFiscalYear, lastFiscalYear, last7Days, last30Days, last12Months, …) or { from: "YYYY-MM-DD", to: "YYYY-MM-DD" }. Needs the app\'s calendar.' },
            topN: { type: 'object', description: '{ n, by: "<measure column>", others?: true }: the first n groups of the one split, the rest in one row with "_others" true.' },
            by: { type: 'array', items: { type: 'object' }, description: 'Groups: { path: "customer.region" } or { date: "<date field>", level: "month" }, each with an optional "as".' },
            filters: { type: 'array', items: { type: 'object' }, description: '{ field | path, op, value }; op one of eq, neq, gt, gte, lt, lte, in, notIn, isNull, isNotNull.' },
            params: { type: 'object', description: 'Values for the parameters of calculations, by name.' },
            sort: { type: 'array', items: { type: 'object' }, description: '{ by: <measure key or by column>, dir: "asc" | "desc" }.' },
            limit: { type: 'integer', description: 'At most this many rows (default 50).' },
        },
        required: ['measures'],
    },
    apply: (/** @type {Parameters<typeof import('../measureTools.mts').applyQueryMeasures>[0]} */ draftWrap, /** @type {unknown} */ args) => require('../measureTools.mts').applyQueryMeasures(draftWrap, args),
    mutating: false,
    core: false,
    mcp: true,
    verb: { key: 'studio_measures.act_query_measures', en: 'Read measures' },
};
