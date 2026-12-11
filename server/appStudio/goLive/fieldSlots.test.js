'use strict';

// Every shape in which a definition or a measure names a field (./fieldSlots.mts): the check finds
// it (./fieldRefs.mts, ./fieldChangePlaces.mts) and the switch of a field change moves it
// (./definitionSwitch.mts). A component bound to an aggregate names the columns of its answer:
// those follow the groupBy or aggregates entry they come from, and nothing else.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { switchDefinition, switchMeasures } = require('./definitionSwitch.mts');
const { fieldRefsOf } = require('./fieldRefs.mts');
const { placesOf, placesWithMoves, leftAfterSwitch } = require('./fieldChangePlaces.mts');

const f = (id, key, extra = {}) => ({ id, key, name: key, type: 'text', ...extra });
const MODEL = {
    tables: [
        { id: 'tbl_d', key: 'deals', fields: [f('fld_a', 'amount'), f('fld_an', 'amount_new', { type: 'number' }), f('fld_s', 'stage'), f('fld_c', 'customer', { type: 'relation', relation: { table: 'tbl_c' } })] },
        { id: 'tbl_c', key: 'customers', fields: [f('fld_r', 'region'), f('fld_rn', 'region_new'), f('fld_n', 'name')] },
        { id: 'tbl_m', key: 'messages', fields: [f('fld_mb', 'body'), f('fld_md', 'detail'), f('fld_mdn', 'detail_new')] },
        { id: 'tbl_e', key: 'events', fields: [f('fld_ed', 'detail'), f('fld_edn', 'detail_new'), f('fld_et', 'at')] },
    ],
    measures: [
        { id: 'msr_rev', key: 'revenue', table: 'tbl_d', agg: { fn: 'sum', field: 'amount' } },
        { id: 'msr_north', key: 'north', table: 'tbl_d', agg: { fn: 'count' }, where: [{ path: 'customer.region', op: 'eq', value: 'N' }] },
    ],
};
const spec = (tableId, tableKey, id, key) => ({ tableId, tableKey, from: { id, key }, to: { key: `${key}_new` } });
const AMOUNT = spec('tbl_d', 'deals', 'fld_a', 'amount');
const REGION = spec('tbl_c', 'customers', 'fld_r', 'region');
const spotOf = (s) => ({ tableId: s.tableId, tableKey: s.tableKey, fieldId: s.from.id, fieldKey: s.from.key });
const node = (id, type, props) => ({ id, type, props });
const deals = (kind, extra = {}) => ({ kind, tableId: 'tbl_d', ...extra });
const screen = (...children) => ({ screens: [{ id: 'scr', name: 'Home', sections: [{ id: 'sec', children }] }], actions: {} });

function everyShape() {
    return screen(
        node('n_stat', 'stat', { label: 'Won', value: deals('aggregate', { aggregates: [{ fn: 'sum', field: 'amount', as: 'v' }], pick: { row: 'first', column: 'v' } }) }),
        node('n_chart', 'chart', { source: deals('aggregate', { groupBy: [{ field: 'amount' }], aggregates: [{ fn: 'sum', field: 'amount' }], sort: [{ field: 'sum_amount', dir: 'desc' }] }), xKey: 'amount', series: [{ key: 'sum_amount' }] }),
        node('n_band', 'chart', { source: deals('aggregate', { groupBy: [{ field: 'amount', as: 'band' }], aggregates: [{ fn: 'count', as: 'n' }] }), xKey: 'band', series: [{ key: 'n' }] }),
        node('n_table', 'table', { source: deals('records', { sort: { field: 'amount', dir: 'asc' }, filter: [{ any: [{ field: 'amount', op: 'gt', value: 1 }, { field: 'stage', op: 'eq', otherField: 'amount' }] }], search: { fields: ['amount'] } }), columns: [{ key: 'stage' }] }),
        node('n_first', 'stat', { label: 'First', value: deals('record', { path: 'amount' }) }),
        node('n_grid', 'data_grid', { source: deals('records'), columns: [{ key: 'stage', labelFrom: 'amount', toneFrom: 'amount' }] }),
        node('n_kanban', 'kanban', { source: deals('records'), groupByField: 'stage', titleKey: 'amount', cardFields: [{ key: 'amount' }] }),
        node('n_kpi', 'stat', { label: 'By amount', value: { kind: 'measures', measures: ['revenue'], by: [{ path: 'amount' }], filters: [{ field: 'amount', op: 'gt', value: 0 }] } }),
    );
}

const stillNames = (definition, key) => JSON.stringify(definition).includes(`"${key}"`);

test('every binding shape and every field-naming prop is found, and the switch moves each of them', () => {
    const def = everyShape();
    const ids = placesOf({ def, model: MODEL, spot: spotOf(AMOUNT), code: {}, tests: [] }).map((p) => `${p.kind}:${p.id}`).sort();
    assert.deepEqual(ids, ['component:n_band', 'component:n_chart', 'component:n_first', 'component:n_grid', 'component:n_kanban', 'component:n_kpi', 'component:n_stat', 'component:n_table', 'measure:msr_rev'].sort());
    const { definition } = switchDefinition(def, AMOUNT, MODEL);
    assert.deepEqual(fieldRefsOf(definition, MODEL).filter((r) => r.table === 'deals' && r.field === 'amount'), [], 'no read of the old field is left');
    assert.equal(stillNames(definition, 'amount'), false, JSON.stringify(definition));
    assert.equal(placesOf({ def: definition, model: switchMeasures(MODEL, AMOUNT).model, spot: spotOf(AMOUNT), code: {}, tests: [] }).length, 0);
});

test('a component bound to an aggregate: its output columns follow the entry they come from, an `as` keeps its name', () => {
    const { definition } = switchDefinition(everyShape(), AMOUNT, MODEL);
    const [, chart, band] = definition.screens[0].sections[0].children;
    assert.deepEqual(chart.props.source.groupBy, [{ field: 'amount_new' }]);
    assert.equal(chart.props.xKey, 'amount_new', 'the x axis names the groupBy column, which now has the new name');
    assert.deepEqual(chart.props.series, [{ key: 'sum_amount_new' }], 'an aggregate without `as` is called after its field');
    assert.equal(chart.props.source.sort[0].field, 'sum_amount_new');
    assert.deepEqual(band.props.source.groupBy, [{ field: 'amount_new', as: 'band' }]);
    assert.equal(band.props.xKey, 'band', 'an output column with its own name stays');
    assert.equal(fieldRefsOf(everyShape(), MODEL).some((r) => r.field === 'band' || r.field === 'sum_amount' || r.field === 'n'), false, 'an output column is no field');
});

test('a prop names a field of the binding its spec gives it, not of the first binding of the node', () => {
    const thread = () => screen(node('n_thread', 'message_thread', {
        source: { kind: 'records', tableId: 'tbl_m' }, bodyField: 'body',
        eventsSource: { kind: 'records', tableId: 'tbl_e' }, eventsBodyField: 'detail', eventsTimestampField: 'at',
    }));
    const props = (s) => switchDefinition(thread(), s, MODEL).definition.screens[0].sections[0].children[0].props;
    assert.equal(props(spec('tbl_m', 'messages', 'fld_md', 'detail')).eventsBodyField, 'detail', 'a field of the messages with the same name is another field');
    assert.equal(props(spec('tbl_e', 'events', 'fld_ed', 'detail')).eventsBodyField, 'detail_new', 'the events field moves');
    const refs = fieldRefsOf(thread(), MODEL).map((r) => `${r.table}.${r.field}`).sort();
    assert.deepEqual(refs, ['events.at', 'events.detail', 'messages.body']);
});

test('a field of another table read through a relation: filters, a measures binding and a measure of that table move with it', () => {
    const def = screen(
        node('n_list', 'table', { source: deals('records', { filter: [{ field: 'customer.region', op: 'eq', value: 'N' }], expand: [{ field: 'customer', pick: ['region'] }] }), columns: [{ key: 'customer_record.region' }] }),
        node('n_split', 'chart', { source: { kind: 'measures', measures: ['revenue'], by: [{ path: 'customer.region' }] }, xKey: 'region', series: [{ key: 'revenue' }] }),
    );
    const places = placesOf({ def, model: MODEL, spot: spotOf(REGION), code: {}, tests: [] }).map((p) => `${p.kind}:${p.id}`).sort();
    assert.deepEqual(places, ['component:n_list', 'component:n_split', 'measure:msr_north']);
    const { definition } = switchDefinition(def, REGION, MODEL);
    const [list, split] = definition.screens[0].sections[0].children;
    assert.equal(list.props.source.filter[0].field, 'customer.region_new');
    assert.deepEqual(list.props.source.expand[0].pick, ['region_new']);
    assert.equal(list.props.columns[0].key, 'customer_record.region_new');
    assert.equal(split.props.source.by[0].path, 'customer.region_new');
    const measures = switchMeasures(MODEL, REGION);
    assert.deepEqual(measures.moved, ['msr_north']);
    assert.equal(measures.model.measures[1].where[0].path, 'customer.region_new');
});

test('what the walk finds and the switch cannot write is a place that does not move, and is left after the switch', () => {
    const def = screen(node('n_label', 'table', { source: deals('records'), columns: [{ key: 'stage' }], label: { kind: 'formula', expr: 'item["amount"]' } }));
    const input = { def, model: { tables: MODEL.tables }, spot: spotOf(AMOUNT), code: {}, tests: [] };
    assert.deepEqual(placesWithMoves(input, 'amount_new').map((p) => [p.id, p.moves]), [['n_label', false]]);
    const after = switchDefinition(def, AMOUNT, input.model).definition;
    assert.deepEqual(leftAfterSwitch(placesOf({ ...input, def: after })).map((p) => `${p.kind}:${p.id}`), ['component:n_label'], 'it holds the finish, whatever its kind');
});
