'use strict';

/**
 * The limits of measures are settings (measureLimits.mts): each has its default, a refusal names
 * the setting, and 0 is unlimited, except for the parser's bounds, which stop at a hard ceiling
 * (exprTree.test.js). Only where the numbers come from changed: what a query compiles to does not.
 *
 * Run: cd server && node --test core/dataEngine/measures/measureLimits.test.js
 */

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { measureLimit, MEASURE_LIMITS, rangeWords } = require('./measureLimits.mts');
const { compileMeasureQuery } = require('./measureCompiler.mts');
const { measureErrors } = require('../../../appStudio/dataModel/measureValidate.mts');
const { measureModel } = require('../../../testUtils/measureWorld.testkit');

const OWNER = { role: 'owner', viewer: {} };

/** `fn` with these settings, put back afterwards. */
function withEnv(vars, fn) {
    const was = Object.fromEntries(Object.keys(vars).map((k) => [k, process.env[k]]));
    Object.assign(process.env, vars);
    try { return fn(); } finally {
        for (const [k, v] of Object.entries(was)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; }
    }
}

const refusal = (query) => { try { compileMeasureQuery(measureModel(), query, OWNER); return null; } catch (err) { return err.message; } };

test('the defaults are the numbers that were constants', () => {
    const defaults = Object.fromEntries(Object.entries(MEASURE_LIMITS).map(([name, l]) => [name, l.fallback]));
    assert.deepEqual({ ...defaults, cacheBytesPerApp: undefined, exportBytes: undefined }, {
        perApp: 1000, perQuery: 16, pathHops: 4, calcDepth: 10, cacheSeconds: 300, cacheBytesPerApp: undefined, calendarYears: 200,
        whereClauses: 10, perFields: 4, params: 16, inValues: 200, byEntries: 8, filters: 20, sortColumns: 3,
        rollingPeriods: 1000, topN: 1000, ignorePaths: 20, builderListed: 40, builderHinted: 20, builderReadChars: 200, contextEntries: 40, filterValues: 1000, drillRows: 1000, matrixCells: 20000, exportRows: 100000, exportBytes: undefined, deliveryRecipients: 50, deliveryMinIntervalMinutes: 60, exprLength: 2000, exprDepth: 32, exprNodes: 400,
    });
});

test('a query over a limit is refused with the setting named; the setting moves it; 0 lifts it', () => {
    const filters = [{ field: 'status', op: 'eq', value: 'paid' }, { field: 'amount', op: 'gt', value: 1 }];
    withEnv({ STUDIO_MEASURE_MAX_FILTERS: '1' }, () => {
        assert.match(refusal({ measures: ['revenue'], filters }), /filters is a list of at most 1 \(STUDIO_MEASURE_MAX_FILTERS on this installation\) filters/);
    });
    withEnv({ STUDIO_MEASURE_MAX_FILTERS: '0' }, () => assert.equal(refusal({ measures: ['revenue'], filters }), null));
    const by = [{ path: 'status' }, { path: 'customer.region' }];
    withEnv({ STUDIO_MEASURE_MAX_BY: '1' }, () => assert.match(refusal({ measures: ['revenue'], by }), /STUDIO_MEASURE_MAX_BY/));
    withEnv({ STUDIO_MEASURE_MAX_IN_VALUES: '1' }, () => {
        assert.match(refusal({ measures: ['revenue'], filters: [{ field: 'status', op: 'in', value: ['a', 'b'] }] }), /in takes a list of values, from 1 to 1 \(STUDIO_MEASURE_MAX_IN_VALUES/);
    });
    withEnv({ STUDIO_MEASURE_MAX_IN_VALUES: '0' }, () => assert.equal(rangeWords('inValues'), '1 or more'));
});

test('the same limits hold where a measure is saved', () => {
    const model = measureModel();
    const many = { ...model, measures: [...model.measures, { id: 'msr_00ab01', key: 'two_rules', table: 'orders', agg: { fn: 'count' }, where: [{ field: 'status', op: 'eq', value: 'a' }, { field: 'status', op: 'eq', value: 'b' }] }] };
    assert.deepEqual(measureErrors(many).filter((e) => e.includes('two_rules')), []);
    withEnv({ STUDIO_MEASURE_MAX_WHERE: '1' }, () => {
        assert.match(measureErrors(many).join('\n'), /where is a list of at most 1 \(STUDIO_MEASURE_MAX_WHERE on this installation\) clauses/);
    });
    withEnv({ STUDIO_MEASURE_MAX_WHERE: '0' }, () => assert.equal(measureLimit('whereClauses'), Infinity));
});
