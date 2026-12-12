'use strict';

/** The save-time judgement of measures, and the access rule and its widening check. */

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { measureModel } = require('../../testUtils/measureWorld.testkit');

const load = async () => ({
    ...(await import('./measureValidate.mts')),
    ...(await import('../../core/dataEngine/measures/measureAccess.mts')),
    ...(await import('./measureCanonical.mts')),
});

const withMeasures = (measures, tables) => ({ ...measureModel(), ...(tables ? { tables } : {}), measures });
const base = (over) => ({ id: 'msr_aaaa01', key: 'm1', table: 'orders', agg: { fn: 'sum', field: 'amount' }, ...over });

test('the shipped world is valid', async () => {
    const { measureErrors } = await load();
    assert.deepEqual(measureErrors(measureModel()), []);
});

test('a raw table, a linked table and a missing path are refused by name', async () => {
    const { measureErrors } = await load();
    const tables = measureModel().tables.map((t) => (t.key === 'staff' ? { ...t, layer: 'raw' } : t.key === 'countries' ? { ...t, source: { kind: 'linked' } } : t));
    const errs = measureErrors(withMeasures([
        base({ id: 'msr_aaaa01', key: 'a', table: 'staff', agg: { fn: 'count' } }),
        base({ id: 'msr_aaaa02', key: 'b', table: 'countries', agg: { fn: 'count' } }),
        base({ id: 'msr_aaaa03', key: 'c', where: [{ path: 'customer.nope', op: 'eq', value: 1 }] }),
    ], tables));
    assert.equal(errs.length, 3, errs.join('\n'));
    assert.match(errs[0], /raw table/);
    assert.match(errs[1], /linked table/);
    assert.match(errs[2], /"nope" in "customer.nope" is no field/);
});

test('a limit names its setting', async () => {
    const { measureErrors } = await load();
    const errs = measureErrors(withMeasures([base({}), base({ id: 'msr_aaaa02', key: 'm2' })]), { STUDIO_MEASURE_MAX_PER_APP: '1' });
    assert.equal(errs.length, 1);
    assert.match(errs[0], /STUDIO_MEASURE_MAX_PER_APP/);
    const path = measureErrors(withMeasures([base({ where: [{ path: 'customer.country.name', op: 'eq', value: 'x' }] })]), { STUDIO_MEASURE_MAX_PATH_HOPS: '1' });
    assert.match(path.join('\n'), /at most 1/);
});

test('calculations: a circle, too many levels, an unknown name, a comparison as the value', async () => {
    const { measureErrors } = await load();
    const calc = (id, key, expr) => ({ id: `msr_cccc0${id}`, key, calc: expr });
    assert.match(measureErrors(withMeasures([base({}), calc(1, 'x', 'y + m1'), calc(2, 'y', 'x * 2')])).join('\n'), /circle: "x", "y"/);
    const deep = measureErrors(withMeasures([base({}), calc(1, 'c1', 'm1 * 2'), calc(2, 'c2', 'c1 * 2'), calc(3, 'c3', 'c2 * 2')]), { STUDIO_MEASURE_MAX_CALC_DEPTH: '2' });
    assert.match(deep.join('\n'), /"c3" stacks 3 calculations.*STUDIO_MEASURE_MAX_CALC_DEPTH/);
    assert.match(measureErrors(withMeasures([base({}), calc(1, 'c1', 'm1 * rate')])).join('\n'), /names "rate"/);
    assert.match(measureErrors(withMeasures([base({}), calc(1, 'c1', 'm1 > 2')])).join('\n'), /is a number/);
});

test('what the read would refuse or fail on is refused at save: the wrong field kind, a cross-table calc, a date in a calc, a filter value', async () => {
    const { measureErrors } = await load();
    const errs = (measures) => measureErrors(withMeasures(measures)).join('\n');
    assert.match(errs([base({ agg: { fn: 'sum', field: 'status' } })]), /agg.sum reads number fields; "status" holds text/);
    assert.match(errs([base({ agg: { fn: 'last', field: 'ordered_on', orderBy: 'ordered_on' } })]), /agg.last reads number fields/);
    assert.equal(errs([base({ agg: { fn: 'max', field: 'ordered_on' } }), base({ id: 'msr_aaaa02', key: 'm2', agg: { fn: 'countDistinct', field: 'status' } })]), '');
    assert.match(errs([base({}), base({ id: 'msr_aaaa02', key: 'heads', table: 'staff', agg: { fn: 'count' } }), { id: 'msr_cccc01', key: 'c1', calc: 'm1 / heads' }]),
        /calc reads measures of different tables/);
    // One table named by id in one measure and by key in the other is one table.
    assert.equal(errs([base({}), base({ id: 'msr_aaaa02', key: 'm2', table: 'tbl_ord001', agg: { fn: 'count' } }), { id: 'msr_cccc01', key: 'c1', calc: 'm1 / m2' }]), '');
    assert.match(errs([base({ agg: { fn: 'max', field: 'ordered_on' } }), { id: 'msr_cccc01', key: 'c1', calc: 'm1 * 2' }]), /calculates with "m1", which answer a date/);
    assert.match(errs([base({ where: [{ field: 'amount', op: 'gt', value: 'abc' }] })]), /"amount" holds numbers; "abc" is no number/);
    assert.match(errs([base({ where: [{ field: 'ordered_on', op: 'in', value: ['2026-01-01', 'soon'] }] })]), /"ordered_on" holds dates/);
    assert.equal(errs([base({ where: [{ field: 'amount', op: 'gt', value: '10' }, { field: 'ordered_on', op: 'gte', value: '2026-01-01' }] })]), '');
});

test('canonical form: ids and keys are given, the version follows the words, the indexes are marked', async () => {
    const { canonicalMeasures, measuresModelVersion, indexMeasureFields } = await load();
    const repairs = [];
    const [m] = canonicalMeasures({ measures: [{ name: 'Net revenue', table: 'orders', agg: { fn: 'count' } }] }, repairs);
    assert.match(m.id, /^msr_[0-9a-f]{6}$/);
    assert.equal(m.key, 'net_revenue');
    assert.equal(measuresModelVersion({ measures: [] }), 1);
    assert.equal(measuresModelVersion(measureModel()), 2);
    const model = measureModel();
    const marked = indexMeasureFields(model, repairs);
    assert.deepEqual(marked.sort(), ['orders.customer', 'orders.ordered_on']);
    assert.equal(model.tables.find((t) => t.key === 'orders').fields.find((f) => f.key === 'ordered_on').indexed, true);
});

test('hidden per role, and a change that shows a hidden measure to a role is a widening', async () => {
    const { hiddenMeasuresByRole, widenedMeasures } = await load();
    const before = measureModel();
    const hidden = hiddenMeasuresByRole(before);
    assert.deepEqual(hidden.member, ['north_revenue', 'north_share', 'salary_total']);
    assert.deepEqual(hidden.manager, []);
    const after = measureModel();
    after.tables.find((t) => t.key === 'staff').fields.find((f) => f.key === 'salary').access = { read: ['manager', 'member'] };
    assert.deepEqual(widenedMeasures(before, after), { member: ['salary_total'] });
    assert.deepEqual(widenedMeasures(after, before), {});
});
