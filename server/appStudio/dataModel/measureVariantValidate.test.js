'use strict';

/**
 * The save-time judgement of a measure's time variants and of a version of a measure: the
 * switches are known words, each once, they need the calendar and a date, a last value has none,
 * and a version follows the measure it is a version of.
 */

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { measureModel } = require('../../testUtils/measureWorld.testkit');

const load = () => import('./measureValidate.mts');
const CALENDAR = { timeZone: 'Europe/Amsterdam', fiscalYearStartMonth: 1, firstYear: 2024, lastYear: 2027 };
const revenue = (over = {}) => ({ id: 'msr_bbbb01', key: 'revenue', table: 'orders', agg: { fn: 'sum', field: 'amount' }, dateField: 'ordered_on', ...over });
const withMeasures = (measures, calendar = CALENDAR) => ({ ...measureModel(), ...(calendar ? { calendar } : {}), measures });

test('switches on a measure with a date and the calendar are saved', async () => {
    const { measureErrors } = await load();
    assert.deepEqual(measureErrors(withMeasures([revenue({ variants: ['lastYear', 'monthToDate', 'yearToDate', 'changeLastYearPct', 'last12Months'] })])), []);
    assert.deepEqual(measureErrors(withMeasures([revenue({ variants: [] })], null)), [], 'no switches need no calendar');
});

test('an unknown or doubled switch, no calendar, no date and a last value are refused by name', async () => {
    const { measureErrors } = await load();
    const errs = measureErrors(withMeasures([
        revenue({ variants: ['lastYear', 'nextYear', 'lastYear'] }),
        revenue({ id: 'msr_bbbb02', key: 'undated', dateField: undefined, variants: ['yearToDate'] }),
        revenue({ id: 'msr_bbbb03', key: 'latest', agg: { fn: 'last', field: 'amount', orderBy: 'ordered_on', per: ['customer'] }, variants: ['lastYear'] }),
    ]));
    assert.equal(errs.length, 4, errs.join('\n'));
    assert.match(errs[0], /"revenue"\)\.variants holds "nextYear"/);
    assert.match(errs[1], /names a switch twice/);
    assert.match(errs[2], /"undated"\)\.variants .* give the measure a dateField/);
    assert.match(errs[3], /"latest"\) is a last, first or date value/);
    const noCalendar = measureErrors(withMeasures([revenue({ variants: ['lastYear'] })], null));
    assert.match(noCalendar.join('\n'), /set the app's calendar first/);
});

test('a version names a measure that is no version, and follows its switches', async () => {
    const { measureErrors } = await load();
    const paid = (over) => revenue({ id: 'msr_bbbb04', key: 'paid', where: [{ field: 'status', op: 'eq', value: 'paid' }], versionOf: 'revenue', ...over });
    assert.deepEqual(measureErrors(withMeasures([revenue({ variants: ['lastYear'] }), paid({})])), []);
    const errs = measureErrors(withMeasures([
        revenue({ variants: ['lastYear'] }),
        paid({ variants: ['yearToDate'] }),
        paid({ id: 'msr_bbbb05', key: 'paid_north', versionOf: 'paid' }),
        paid({ id: 'msr_bbbb06', key: 'orphan', versionOf: 'gone' }),
    ]));
    assert.equal(errs.length, 3, errs.join('\n'));
    assert.match(errs[0], /"paid"\) is a version of "revenue" and follows its variants/);
    assert.match(errs[1], /versionOf "paid" is a version itself/);
    assert.match(errs[2], /versionOf "gone" is no measure/);
});
