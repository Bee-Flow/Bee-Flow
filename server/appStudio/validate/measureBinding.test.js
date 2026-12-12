'use strict';

/**
 * The `measures` binding: what the validator says about it, and that a definition holding one
 * needs schema version 4, which an installation reading up to 3 refuses with a 422.
 */

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { validateBinding } = require('./bindings');
const { measureModel } = require('../../testUtils/measureWorld.testkit');
const { emptyDefinition, SCHEMA_VERSION_CURRENT } = require('../componentSpecs');
const { requiredSchemaVersion, isSchemaNewer, schemaNewerError } = require('../schemaSince.mts');

/** `fn` run as an installation that reads up to schema `max` (the gate reads componentSpecs' current version). */
function asInstallationUpTo(max, fn) {
    const specs = require('../componentSpecs');
    const was = specs.SCHEMA_VERSION_CURRENT;
    specs.SCHEMA_VERSION_CURRENT = max;
    try { return fn(); } finally { specs.SCHEMA_VERSION_CURRENT = was; }
}

function findings(binding, model = measureModel()) {
    const errors = [];
    const ctx = { pushE: (r) => errors.push(r), pushW: (r) => errors.push(r), actionIds: new Set(), dataMeasureModel: model };
    validateBinding('source', binding, 'screens[0].x.props.source', ctx);
    return errors.map((e) => `${e.code}: ${e.message}`);
}

test('a binding the read would answer validates clean, formula values included', () => {
    assert.deepEqual(findings({ kind: 'measures', measures: ['revenue', 'margin'], by: [{ date: 'ordered_on', level: 'month' }] }), []);
    assert.deepEqual(findings({ kind: 'measures', measures: ['forecast'], params: { growth: { kind: 'formula', expr: 'vars.growth' } },
        filters: [{ field: 'status', op: 'eq', value: { kind: 'formula', expr: 'vars.status' } }] }), []);
});

test('an unknown measure, a bad path and an unknown key are named with the read\'s own sentence', () => {
    assert.match(findings({ kind: 'measures', measures: ['nope'] }).join('\n'), /binding.unknown_measure: .*unknown measure: nope/);
    assert.match(findings({ kind: 'measures', measures: ['revenue'], by: [{ path: 'customer.nope' }] }).join('\n'), /binding.measures_invalid: .*unknown field: nope/);
    assert.match(findings({ kind: 'measures', measures: [] }).join('\n'), /names the measures it reads/);
    assert.match(findings({ kind: 'measures', measures: ['revenue'], tableId: 'orders' }).join('\n'), /does not read tableId/);
});

test('an unknown measure key names the keys of the app\'s measures with their names, so a name is not taken for a key', () => {
    const errors = [];
    const ctx = { pushE: (r) => errors.push(r), pushW: (r) => errors.push(r), actionIds: new Set(), dataMeasureModel: measureModel() };
    validateBinding('source', { kind: 'measures', measures: ['Revenue'] }, 'screens[0].x.props.source', ctx);
    assert.match(errors[0].hint, /Use a measure KEY, not its name\. The measures of this app: revenue "Revenue", cost_total, /);
});

/** The findings of a definition with one chart, validated as the builder (or a person, `asPerson`) saves it. */
function chartFindings(props, { datasets = [], asPerson = false } = {}) {
    const { validateAppDefinition } = require('../validate');
    const def = emptyDefinition('Numbers');
    def.screens[0].sections = [{ id: 'sec_1', children: [{ id: 'n_chart', type: 'chart', props: { chartType: 'line', ...props } }] }];
    const out = validateAppDefinition(def, { dataModel: { ...measureModel(), calendar: { timeZone: 'Europe/Amsterdam' } }, datasets, ...(asPerson ? { dataRefsAsWarnings: true } : {}) });
    const pick = (list) => list.filter((f) => f.code === 'chart.measure_column_unknown').map((f) => `${f.path}: ${f.message} ${f.hint}`);
    return { errors: pick(out.errors), warnings: pick(out.warnings) };
}

test('a chart on measures whose axis or series names no column of the answer is an empty chart: the builder is told, with the columns there are', () => {
    const by = [{ date: 'ordered_on', level: 'month' }];
    const pct = { measure: 'revenue', variant: { compare: 'previousPeriod', as: 'changePct' } };
    // Drawn: the axis on the split, the series on the value and its change in %.
    assert.deepEqual(chartFindings({ source: { kind: 'measures', measures: ['revenue', pct], by }, xKey: 'ordered_on_month', series: [{ key: 'revenue' }, { key: 'revenue_pp_change_pct' }] }).errors, []);
    // Guessed names: every one is named, with the columns to pick from.
    const { errors } = chartFindings({ source: { kind: 'measures', measures: ['revenue', pct], by }, xKey: 'month', series: [{ key: 'won_revenue' }, { key: 'change_pct' }] });
    assert.equal(errors.length, 3);
    assert.match(errors[0], /props\.xKey: The chart reads "month", which its measures binding does not answer: the chart stays empty\. Its columns: split ordered_on_month \(for xKey\); measures revenue, revenue_pp_change_pct/);
    assert.match(errors[2], /series\[1\]\.key: The chart reads "change_pct"/);
});

test('a chart on a saved dataset that reads measures is checked the same way; a person\'s draft save gets a warning, never a refusal', () => {
    const datasets = [{ id: 'ds_growth', name: 'Growth', measureRead: { measures: [{ measure: 'revenue', variant: { compare: 'previousPeriod', as: 'changePct' } }], by: [{ date: 'ordered_on', level: 'month' }] } }];
    const props = { source: { kind: 'dataset', datasetId: 'ds_growth' }, xKey: 'ordered_on_month', series: [{ key: 'change_pct' }] };
    assert.equal(chartFindings(props, { datasets }).errors.length, 1);
    const person = chartFindings(props, { datasets, asPerson: true });
    assert.deepEqual([person.errors.length, person.warnings.length], [0, 1]);
    assert.deepEqual(chartFindings({ ...props, series: [{ key: 'revenue_pp_change_pct' }] }, { datasets }).errors, []);
    // A dataset that reads no measures, and a chart without a split, keep their own fields as they are.
    assert.deepEqual(chartFindings({ source: { kind: 'measures', measures: ['revenue'] }, xKey: 'label', series: [{ key: 'revenue' }] }).errors, []);
});

test('a person reads the finding in words; a chart that still draws is a warning at publication, an error for the builder', () => {
    const { validateAppDefinition } = require('../validate');
    const def = emptyDefinition('Numbers');
    const source = { kind: 'measures', measures: ['revenue', 'order_count'], by: [{ date: 'ordered_on', level: 'month' }] };
    def.screens[0].sections = [{ id: 'sec_1', children: [{ id: 'n_chart', type: 'chart', props: { chartType: 'line', source, xKey: 'ordered_on_month', series: [{ key: 'revenue' }, { key: 'gone' }] } }] }];
    const opts = { dataModel: measureModel() };
    const builder = validateAppDefinition(def, opts);
    const found = builder.errors.find((f) => f.code === 'chart.measure_column_unknown');
    assert.deepEqual(found.msg, { key: 'studio_measures.chart_column_gone', values: { name: 'gone', columns: 'ordered_on_month, revenue, order_count' } });
    const publication = validateAppDefinition(def, { ...opts, partialChartsAsWarnings: true });
    assert.equal(publication.errors.some((f) => f.code === 'chart.measure_column_unknown'), false);
    assert.equal(publication.warnings.some((f) => f.code === 'chart.measure_column_unknown'), true);
    // Nothing left to draw: refused at publication too.
    def.screens[0].sections[0].children[0].props.series = [{ key: 'gone' }];
    assert.equal(validateAppDefinition(def, { ...opts, partialChartsAsWarnings: true }).errors.some((f) => f.code === 'chart.measure_column_unknown'), true);
});

test('pick, which both runtimes apply, is accepted with a column of the answer and refused otherwise', () => {
    const by = [{ date: 'ordered_on', level: 'month' }];
    assert.deepEqual(findings({ kind: 'measures', measures: ['revenue'], by, pick: { row: 'last', column: 'revenue' } }), []);
    assert.deepEqual(findings({ kind: 'measures', measures: ['revenue'], by, pick: { column: 'ordered_on_month' } }), []);
    assert.match(findings({ kind: 'measures', measures: ['revenue'], pick: { column: 'cost' } }).join('\n'), /picks "cost", which is no column/);
    assert.match(findings({ kind: 'measures', measures: ['revenue'], pick: { row: 'middle' } }).join('\n'), /pick.row is "first" or "last"/);
    assert.match(findings({ kind: 'measures', measures: ['revenue'], pick: 'revenue' }).join('\n'), /pick is \{ row/);
});

test('variants, a share, a range and a top N validate in a binding; a bad word is named with the read\'s sentence', () => {
    const model = { ...measureModel(), calendar: { timeZone: 'Europe/Amsterdam' } };
    const by = [{ date: 'ordered_on', level: 'month' }];
    assert.deepEqual(findings({ kind: 'measures', measures: ['revenue', { measure: 'revenue', variant: { accumulate: 'ytd', compare: 'previousYear', as: 'changePct', toDate: true } }], by, range: 'thisYear' }, model), []);
    assert.deepEqual(findings({ kind: 'measures', measures: [{ measure: 'revenue', share: 'total', ignore: ['customer.region'] }], by: [{ path: 'customer.region' }] }, model), []);
    assert.deepEqual(findings({ kind: 'measures', measures: ['revenue'], by: [{ path: 'status' }], topN: { n: 3, by: 'revenue', others: true }, pick: { column: '_others' } }, model), []);
    assert.match(findings({ kind: 'measures', measures: [{ measure: 'revenue', variant: { compare: 'lastWeek' } }], by }, model).join('\n'), /variant.compare is one of previousPeriod, previousYear/);
    assert.match(findings({ kind: 'measures', measures: [{ measure: 'revenue', variant: { compare: 'previousYear' } }] }, model).join('\n'), /split the query by a date or give it a range/);
});

test('variant words in a measures binding need schema 4: an installation that reads up to 3 refuses the app with a 422', async () => {
    const { isNewerSchemaVersion } = await import('../../shared/appDefinition/schemaEnvelope.mjs');
    const def = emptyDefinition('Numbers');
    const value = { kind: 'measures', measures: [{ measure: 'revenue', variant: { accumulate: 'ytd', compare: 'previousYear' } }], by: [{ date: 'ordered_on', level: 'month' }], range: 'thisYear' };
    def.screens[0].sections = [{ id: 'sec_1', children: [{ id: 'n_chart', type: 'chart', props: { data: value } }] }];
    assert.equal(requiredSchemaVersion(def), 4);
    const stored = { ...def, schemaVersion: requiredSchemaVersion(def) };
    // What an installation that reads up to 3 does with it: a newer definition, refused before anything is stored.
    assert.equal(isNewerSchemaVersion(stored, 3), true);
    assert.equal(isNewerSchemaVersion(stored, SCHEMA_VERSION_CURRENT), false);
    asInstallationUpTo(3, () => {
        assert.equal(isSchemaNewer(stored), true);
        assert.equal(schemaNewerError(stored).status, 422);
    });
});

test('a definition with a measures binding needs schema 4; an installation that reads up to 3 refuses it', () => {
    const def = emptyDefinition('Numbers');
    def.screens[0].sections = [{ id: 'sec_1', children: [{ id: 'n_stat', type: 'stat', props: { label: 'Revenue', value: { kind: 'measures', measures: ['revenue'] } } }] }];
    assert.equal(requiredSchemaVersion(def), 4);
    const stored = { ...def, schemaVersion: 4 };
    assert.equal(isSchemaNewer(stored), false, 'this installation reads it');
    asInstallationUpTo(3, () => {
        assert.equal(isSchemaNewer(stored), true);
        const err = schemaNewerError(stored);
        assert.equal(err.status, 422);
        assert.match(err.message, /newer version of Bee Flow .*reads up to 3/);
    });
});
