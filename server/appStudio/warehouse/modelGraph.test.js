/**
 * The data graph of the Map view and the impact list before a change (modelGraph.mts): which model
 * tables break, which follow them, which screens and other readers lose what they read. Pure.
 *
 * Run: cd server && NODE_ENV=test node --require ./testUtils/registerFeatures.js --test appStudio/warehouse/modelGraph.test.js
 */

const test = require('node:test');
const assert = require('node:assert/strict');

const { dataGraph, impactOf } = require('./modelGraph.mts');

const access = { default: 'role', roles: {}, rowFilters: {} };
const RAW = { id: 'tbl_raw001', key: 'orders_raw', name: 'Orders (raw)', layer: 'raw', access: { default: 'owner', roles: {}, rowFilters: {} },
    fields: [{ id: 'fld_a1', key: 'customer', type: 'text' }, { id: 'fld_a2', key: 'total', type: 'number' }, { id: 'fld_a3', key: 'note', type: 'text' }] };
const ORDERS = { id: 'tbl_mod001', key: 'orders', name: 'Orders', layer: 'model', access, recipe: { steps: [{ from: RAW.id }] },
    fields: [{ id: 'fld_b1', key: 'customer', type: 'text' }, { id: 'fld_b2', key: 'total', type: 'number' }] };
const PER_CUSTOMER = { id: 'tbl_mod002', key: 'per_customer', name: 'Per customer', layer: 'model', access,
    recipe: { steps: [{ from: ORDERS.id }, { group: { by: ['customer'], aggregates: { revenue: 'sum(total)' } } }] },
    fields: [{ id: 'fld_c1', key: 'customer', type: 'text' }, { id: 'fld_c2', key: 'revenue', type: 'number' }] };
const TOP = { id: 'tbl_mod003', key: 'top', name: 'Top customers', layer: 'model', access,
    recipe: { steps: [{ from: PER_CUSTOMER.id }, { filter: { filters: [{ field: 'revenue', op: 'gt', value: 100 }] } }] },
    fields: [{ id: 'fld_d1', key: 'customer', type: 'text' }] };
const NOTES = { id: 'tbl_mod004', key: 'notes', name: 'Notes', layer: 'model', access, recipe: { steps: [{ from: RAW.id }] },
    fields: [{ id: 'fld_e1', key: 'note', type: 'text' }] };
const SOURCE = { id: 'src_orders', name: 'Orders', kind: 'rest', load: { target: RAW.id, strategy: 'full', key: ['customer'] } };
const MODEL = { modelVersion: 2, tables: [RAW, ORDERS, PER_CUSTOMER, TOP, NOTES], connectors: [SOURCE], measures: [{ id: 'm1', key: 'revenue_total', table: PER_CUSTOMER.id }] };
const DEF = { screens: [{ id: 'scr_top', name: 'Top', sections: [{ id: 's1', children: [{ id: 'n1', type: 'table', props: { source: { kind: 'records', tableId: PER_CUSTOMER.id }, columns: [{ field: 'revenue' }] } }] }] }] };

test('the graph lists every source and table, what loads and reads what, and the screens on each table', () => {
    const g = dataGraph(MODEL, DEF);
    assert.deepEqual(g.nodes.map((n) => `${n.kind}:${n.key}`), ['source:src_orders', 'raw:orders_raw', 'model:orders', 'model:per_customer', 'model:top', 'model:notes']);
    assert.deepEqual(g.edges.map((e) => `${e.from}>${e.to}:${e.kind}`), [
        'src_orders>tbl_raw001:loads', 'tbl_raw001>tbl_mod001:reads', 'tbl_mod001>tbl_mod002:reads', 'tbl_mod002>tbl_mod003:reads', 'tbl_raw001>tbl_mod004:reads',
    ]);
    assert.deepEqual(g.screens, [{ id: 'scr_top', name: 'Top', tables: [PER_CUSTOMER.id] }]);
});

test('a relation field is a link from its table to the one it points at, and a table carries its rows when counts are given', () => {
    const CUSTOMERS = { id: 'tbl_app001', key: 'customers', name: 'Customers', access, fields: [{ id: 'fld_f1', key: 'name', type: 'text' }] };
    const linked = { ...ORDERS, fields: [...ORDERS.fields, { id: 'fld_b3', key: 'customer_ref', type: 'relation', relation: { table: CUSTOMERS.id, on: 'name', fk: false } }] };
    const back = { ...CUSTOMERS, fields: [...CUSTOMERS.fields, { id: 'fld_f2', key: 'orders', type: 'relation', relation: { table: ORDERS.id, many: true } }] };
    const model = { ...MODEL, tables: [RAW, linked, back] };
    const g = dataGraph(model, DEF, { orders: 12, customers: 3 });
    assert.deepEqual(g.edges.filter((e) => e.kind === 'links'), [{ from: ORDERS.id, to: CUSTOMERS.id, kind: 'links', field: 'customer_ref' }], 'the many side of a pair is no second line');
    assert.deepEqual(g.nodes.map((n) => `${n.key}:${n.rows}`), ['src_orders:undefined', 'orders_raw:null', 'orders:12', 'customers:3']);
    assert.equal(dataGraph(model, DEF).nodes.some((n) => 'rows' in n), false, 'no counts, no rows');
});

test('removing a column lists the model tables it breaks, the ones that follow them, and nothing it does not touch', () => {
    const items = impactOf(MODEL, DEF, { tableId: ORDERS.id, field: 'total' });
    assert.deepEqual(items.map((i) => `${i.kind}:${i.name}:${i.why ?? ''}`), ['model_table:Per customer:breaks', 'model_table:Top customers:follows']);
    assert.match(items[0].detail, /reads no column/);
    assert.deepEqual(impactOf(MODEL, DEF, { tableId: RAW.id, field: 'note' }).map((i) => i.name), ['Notes'], 'Orders does not read note');
});

test('renaming a column a screen shows, and removing a whole table, list the screens and other readers too', () => {
    const renamed = impactOf(MODEL, DEF, { tableId: PER_CUSTOMER.id, field: 'revenue', to: 'turnover' });
    assert.deepEqual(renamed.map((i) => `${i.kind}:${i.name}`), ['model_table:Top customers', 'screen:Top']);
    const gone = impactOf(MODEL, DEF, { tableId: PER_CUSTOMER.id });
    assert.deepEqual(gone.map((i) => (i.kind === 'reader' ? i.text : `${i.kind}:${i.name}`)), ['model_table:Top customers', 'screen:Top', 'measure revenue_total']);
});

test('a column a measure adds up, filters or dates by lists that measure; a column no measure reads does not', () => {
    const measures = [
        { key: 'revenue', name: 'Revenue', table: ORDERS.key, agg: { fn: 'sum', field: 'total' } },
        { key: 'big', name: 'Big orders', table: ORDERS.id, agg: { fn: 'count' }, where: [{ field: 'customer', op: 'eq', value: 'a' }] },
        { key: 'per_day', table: ORDERS.id, agg: { fn: 'count' }, dateField: 'placed_on' },
        { key: 'elsewhere', name: 'Elsewhere', table: PER_CUSTOMER.id, agg: { fn: 'sum', field: 'total' } },
    ];
    const model = { ...MODEL, measures };
    const named = (field) => impactOf(model, DEF, { tableId: ORDERS.id, field }).filter((i) => i.kind === 'measure').map((i) => i.name);
    assert.deepEqual(named('total'), ['Revenue'], 'only a measure on this table');
    assert.deepEqual(named('customer'), ['Big orders']);
    assert.deepEqual(named('placed_on'), ['per_day'], 'without a name: its key');
    assert.deepEqual(named('note'), []);
});
