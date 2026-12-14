'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { analyze, parseOptions } = require('./engine.mts');
const { executeDataStep } = require('../actionExecutor');
const { applyToolCall } = require('../builderTools');
const { emptyDefinition } = require('../componentSpecs');
const { stepPolicy } = require('../componentSpecs/stepRegistry');

const calculate = (rows, opts) => analyze(rows, parseOptions(opts));
const monthly = { kind: 'forecast', dateField: 'date', valueField: 'amount' };
const dates = Array.from({ length: 10 }, (_, i) => ({ date: new Date(Date.UTC(2025, i + 2, 1)).toISOString(), amount: String(10 * i) }));
const training = Array.from({ length: 30 }, (_, i) => ({ hours: i, distance: i % 4, price: 2 * i + 3 * (i % 4) + 10 }));
const regression = { kind: 'predict', features: ['hours', 'distance'], valueField: 'price' };
const outliers = { kind: 'detect_anomalies', valueField: 'amount', labelField: 'invoice' };

test('rolling validation selects a trend, ordered by calendar, across a year boundary', () => {
    const forecast = calculate([...dates].reverse(), monthly);
    assert.deepEqual(forecast.rows, ['01', '02', '03'].map((m, i) => ({ date: '2026-' + m + '-01', value: 100 + 10 * i })));
    assert.equal(forecast.method, 'trend');
    assert.equal(forecast.mae, 0);
    assert.equal(forecast.baselineMae, 10);
    assert.equal(forecast.validationCount, 3);
    const grouped = calculate([...dates, { date: '2026-01-01T00:30:00+02:00', amount: 10 }], { ...monthly, aggregation: 'mean' });
    assert.equal(grouped.history.at(-1).value, 50);
    assert.equal(grouped.periods, 10);
});

test('missing periods require an explicit choice, dates are checked before grouping', () => {
    const withGap = dates.filter((_, i) => i !== 4);
    assert.throws(() => calculate(withGap, monthly), { code: 'forecast_gaps' });
    const result = calculate(withGap, { ...monthly, gaps: 'zero' });
    assert.equal(result.filled, 1);
    assert.equal(result.history[4].value, 0);
    assert.throws(() => calculate(dates.slice(0, 5), monthly), { code: 'forecast_short' });
    assert.throws(() => calculate([{ date: '2025-02-29', amount: 123 }], monthly), { code: 'analysis_date' });
    assert.throws(() => calculate(dates, { ...monthly, horizon: 200 }), { code: 'analysis_options' });
    assert.throws(() => calculate(dates, { ...monthly, method: 'seasonal' }), { code: 'forecast_cycle' });
});

test('weekly seasonality repeats across leap day and UTC week aggregation starts Monday', () => {
    const values = Array.from({ length: 42 }, (_, i) => ({ date: new Date(Date.UTC(2024, 1, 5 + i)), amount: i % 7 }));
    const daily = calculate(values, { ...monthly, interval: 'day', horizon: 9 });
    assert.equal(daily.method, 'seasonal');
    assert.equal(daily.rows[7].value, 0);
    assert.equal(daily.rows[8].value, 1);
    const weekly = calculate(values, { ...monthly, interval: 'week' });
    assert.equal(weekly.history[0].date, '2024-02-05');
    assert.deepEqual(weekly.rows[0], { date: '2024-03-18', value: 21 });
});

test('regression scores unlabelled rows, flags extrapolation, refits preprocessing in cross-validation', () => {
    const result = calculate([...training, { hours: 45, distance: 4, price: null, ref: 'Q' }], { ...regression, labelField: 'ref' });
    assert.equal(result.trainingCount, training.length);
    assert.equal(result.rows[0].label, 'Q');
    assert.ok(Math.abs(result.rows[0].value - 112) < 0.02);
    assert.ok(result.rows[0].outsideRange);
    assert.ok(result.mae < 0.01 && result.baselineMae > 10);
    const scenario = calculate(training, { ...regression, scenario: { hours: '0', distance: 1 } });
    assert.ok(Math.abs(scenario.rows[0].value - 13) < 0.02);
    assert.equal(scenario.rows[0].outsideRange, false);
});

test('collinear predictors are supported, missing or leaking predictors fail closed', () => {
    const rows = training.map((row) => ({ ...row, duplicate: row.hours }));
    const input = { ...regression, features: ['hours', 'duplicate'], scenario: { hours: 1, duplicate: 1 } };
    assert.ok(Number.isFinite(calculate(rows, input).rows[0].value));
    assert.throws(() => calculate(rows, { ...regression, features: ['price'] }), { code: 'predict_features' });
    assert.throws(() => calculate(rows, { ...input, scenario: { hours: 2 } }), { code: 'predict_scenario' });
    assert.throws(() => calculate(rows.slice(0, 6), input), { code: 'predict_short' });
    assert.throws(() => calculate(rows, regression), { code: 'predict_target' });
    assert.throws(() => calculate(rows, { ...input, scenario: { hours: '', duplicate: 1 } }), { code: 'analysis_number' });
});

test('outliers compare peers, count excluded rows and distinguish a constant group from a z score', () => {
    const group = (region, amounts) => amounts.map((amount, i) => ({ amount, region, invoice: region + i }));
    const rows = [...group('a', [5, 5, 5, 5, 6]), ...group('b', [100, 98, 102, 99, 101, 2, null]), ...group('c', [1, 9])];
    const result = calculate(rows, { ...outliers, groupField: 'region' });
    assert.equal(result.small, 2);
    assert.equal(result.empty, 1);
    assert.equal(result.checked, 11);
    assert.equal(result.count, 2);
    const [high, low] = result.rows;
    assert.equal(high.label, 'a4');
    assert.equal(high.groupSize, 5);
    assert.equal(low.groupSize, 6);
    assert.equal(high.score, null);
    assert.equal(high.method, 'constant');
    assert.equal(low.direction, 'low');
    assert.ok(low.value < low.lower && low.score > result.threshold);
    assert.throws(() => calculate(rows.slice(0, 2), outliers), { code: 'outlier_short' });
    assert.equal(calculate(group('x', [1, 1, 1, 1, 1]), outliers).count, 0);
});

test('never silently coerce invalid or empty values or train on an oversized selection', () => {
    for (const amount of [null, '', '0xff', false, {}, Infinity, '2,5']) {
        assert.throws(() => calculate([{ ...dates[0], amount }], monthly), { code: 'analysis_number' });
    }
    assert.throws(() => calculate(Array(5001).fill(dates[0]), monthly), { code: 'analysis_limit' });
    assert.throws(() => calculate([], monthly), { code: 'analysis_empty' });
});

test('the builder discovers the four actions, saves each, and a custom event receives the actual local result', async () => {
    const state = { def: emptyDefinition('Analysis'), dataModel: { modelVersion: 1, tables: [] }, userId: 'owner', datasetIds: [] };
    const fixtures = [
        [monthly, dates],
        [regression, [...training, { hours: 6, distance: 1, price: null }]],
        [{ ...outliers, labelField: 'date' }, dates],
        [{ kind: 'optimize', mode: 'budget', labelField: 'date', costField: 'amount', valueField: 'amount', capacity: { kind: 'formula', expr: 'value.budget' } }, dates],
    ];
    const extensions = fixtures.map(([step]) => step.kind);
    const catalog = await applyToolCall('app_inspect_catalog', { extensions, components: ['topic:ai_actions'] }, state);
    for (const [step, rows] of fixtures) {
        assert.ok(catalog.extensions[step.kind].includes('resultVar'));
        assert.ok(catalog.topics.ai_actions.includes(step.kind));
        assert.equal(stepPolicy(step.kind, 'public'), 'refuse');
        assert.equal(stepPolicy(step.kind, 'egress'), 'internal');
        const action = { kind: 'sequence', resultShape: { type: 'json' }, steps: [
            { ...step, source: { kind: 'formula', expr: 'value.rows' }, resultVar: 'analysis' },
            { kind: 'return', value: { kind: 'formula', expr: 'vars.analysis' } },
        ] };
        const written = await applyToolCall('app_set_action', { action }, state);
        assert.ok(!written.error, written.error);
        const stored = state.def.actions[written.actionId];
        assert.deepEqual(stored.resultShape, { type: 'json' });
        const run = await executeDataStep({ id: 'app_calc', userId: 'owner' }, state.dataModel, stored.steps[0],
            { role: 'member', viewerId: 'colleague', value: { rows, budget: 50 } });
        assert.ok(run.ok, run.error);
        assert.equal(run.result.inputCount, rows.length);
        if (step.kind === 'optimize') assert.equal(run.result.totalValue, 50);
    }
});
