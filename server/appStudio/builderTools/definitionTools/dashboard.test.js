'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { emptyDefinition } = require('../../componentSpecs');
const { applyAddScreen } = require('./index');
const { validateAppDefinition } = require('../../validate');
const { deriveScreenConstraints } = require('../../../core/llm/screenConstraints');

function draft(layer) {
    const fields = [
        { key: 'name', type: 'text' }, { key: 'stage', type: 'select', options: ['open', 'won'] },
        { key: 'amount', type: 'number' }, { key: 'closed', type: 'datetime' },
        { key: 'invoiced', type: 'number', computed: { expr: 'row.amount' } }, { key: 'contract', type: 'file' },
    ];
    const table = { id: 'tbl_deal01', key: 'deals', name: 'Deals', fields, layer };
    return { def: emptyDefinition('Sales'), dataModel: { tables: [table] } };
}

const dashboard = {
    tableId: 'tbl_deal01', columns: ['name', 'stage', 'amount'], groupBy: 'stage', value: 'amount',
    currency: 'EUR', labels: { count: 'Verkoopkansen', total: 'Omzet', average: 'Gemiddelde', chart: 'Omzet per fase' },
};

test('a dashboard stays inside one app and uses ordinary role-scoped bindings with editable ids', () => {
    const wrap = draft('model');
    const before = structuredClone(wrap.dataModel);
    const result = applyAddScreen(wrap, {
        name: 'Pijplijn', visibleToRoles: ['sales'], dashboard: {
            ...dashboard, actions: { unexpected: true }, source: { kind: 'static', value: [] },
        },
    });
    assert.ok(!result.error, result.error);
    assert.deepEqual(wrap.dataModel, before);
    assert.equal(result.reusedHome, true);
    assert.equal(wrap.def.screens.length, 1);
    const [screen] = wrap.def.screens;
    assert.equal(screen.maxWidth, 'wide');
    assert.deepEqual(screen.visibleToRoles, ['sales']);
    const nodes = screen.sections.flatMap((s) => s.children);
    const props = (key) => nodes.find((n) => n.id === result.ids[key]).props;
    assert.equal(nodes.length, 6);
    assert.equal(props('count').label, 'Verkoopkansen');
    for (const fn of ['sum', 'avg', 'count']) {
        const { value } = props(fn);
        assert.equal(value.tableId, dashboard.tableId);
        assert.equal(value.kind, 'aggregate');
        assert.equal(value.aggregates[0].fn, fn);
        assert.equal(value.pick.column, value.aggregates[0].as);
    }
    assert.equal(props('sum').formatOptions.currency, 'EUR');
    assert.equal(props('breakdown').source.groupBy[0].field, 'stage');
    assert.equal(props('breakdown').source.limit, 10);
    assert.equal(props('records').source.kind, 'records');
    assert.equal(props('records').pagination, 'loadMore');
    assert.deepEqual(props('records').columns.map((c) => c.key), dashboard.columns);
    assert.ok(!JSON.stringify(wrap.def).includes('unexpected'));
});

test('with dates the chart queries the most recent months and plots them in time order', () => {
    const wrap = draft();
    const d = { tableId: dashboard.tableId, columns: ['name', 'closed'], groupBy: 'closed' };
    const made = applyAddScreen(wrap, { name: 'Volume', dashboard: d });
    assert.ok(!made.error, made.error);
    const chart = wrap.def.screens[0].sections.flatMap((s) => s.children).find((n) => n.type === 'chart');
    assert.equal(chart.props.source.groupBy[0].bucket, 'month');
    assert.equal(chart.props.source.sort.dir, 'desc');
    assert.equal(chart.props.xType, 'time');
    assert.equal(chart.props.source.aggregates[0].fn, 'count');
    const verdict = validateAppDefinition(wrap.def, { dataModel: wrap.dataModel });
    assert.equal(verdict.ok, true, JSON.stringify(verdict.errors));
});

test('a missing table, a raw table, invalid types, columns and field references leave the draft alone', () => {
    for (const [layer, change] of [['raw', {}], [null, { tableId: 'tbl_foreign' }],
        [null, { groupBy: 'amount' }], [null, { value: 'invoiced' }], [null, { columns: ['name', 'name'] }],
        [null, { currency: '100' }], [null, { columns: ['private'] }], [null, { columns: ['contract'] }],
        [null, { columns: [] }], [null, { value: 'name' }]]) {
        const wrap = draft(layer);
        const before = structuredClone(wrap);
        const r = applyAddScreen(wrap, { name: 'Bad', dashboard: { ...dashboard, ...change } });
        assert.ok(r.error && r._fixHint);
        assert.deepEqual(wrap, before);
    }
});

test('the starter respects the same total screen budget as any custom screen', () => {
    const wrap = draft();
    wrap._screenConstraint = deriveScreenConstraints('Make exactly one screen');
    applyAddScreen(wrap, { name: 'Original' });
    const before = structuredClone(wrap.def);
    const denied = applyAddScreen(wrap, { name: 'Revenue', dashboard });
    assert.equal(denied.screenLimit, 1);
    assert.deepEqual(wrap.def, before);
});
