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

test('a CRM dashboard groups by the local display field and requests only that label for a selected relation', () => {
    const wrap = draft();
    const [deals] = wrap.dataModel.tables;
    const target = { id: 'tbl_cust01', key: 'customers', fields: [{ key: 'title', type: 'text' }, { key: 'region', type: 'text' }] };
    wrap.dataModel.tables.push(target);
    const relation = { table: target.id, displayField: 'title' };
    deals.fields.push({ key: 'customer', type: 'relation', relation }, { key: 'supplier', type: 'relation', relation });
    const spec = { ...dashboard, columns: ['amount', 'customer'], groupBy: 'customer', relatedField: 'region' };
    const result = applyAddScreen(wrap, { name: 'Accounts', dashboard: spec });
    assert.ok(!result.error, result.error);
    const nodes = wrap.def.screens[0].sections[0].children;
    const grid = nodes.find((n) => n.type === 'data_grid');
    assert.deepEqual(grid.props.source.expand, [{ field: 'customer' }]);
    assert.deepEqual(grid.props.source.fields, ['amount', 'customer']);
    assert.equal(grid.props.columns[1].format, 'relation');
    assert.deepEqual(nodes.find((n) => n.type === 'chart').props.source.groupBy, [
        { field: 'customer', as: 'category', relatedField: 'title' },
    ]);
    assert.ok(validateAppDefinition(wrap.def, { dataModel: wrap.dataModel }).ok);
    for (const patch of [{ layer: 'raw' }, { source: { kind: 'linked' } }, { fields: [] }]) {
        wrap.dataModel.tables[1] = { ...target, ...patch };
        assert.match(applyAddScreen(wrap, { name: 'No', dashboard: spec }).error, /groupBy/);
    }
});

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
    assert.equal(screen.kind, 'dashboard');
    assert.deepEqual(screen.visibleToRoles, ['sales']);
    const nodes = screen.sections.flatMap((s) => s.children);
    const props = (key) => nodes.find((n) => n.id === result.ids[key]).props;
    assert.equal(nodes.length, 6);
    assert.equal(props('breakdown').framed, true);
    assert.equal(props('records').framed, true);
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
    assert.deepEqual(props('records').source.fields, dashboard.columns);
    assert.equal(props('records').pagination, 'loadMore');
    assert.deepEqual(props('records').columns.map((c) => c.key), dashboard.columns);
    assert.equal(props('records').columns[2].format, 'currency');
    assert.deepEqual(props('records').columns[2].formatOptions, { currency: 'EUR', decimals: 2 });
    assert.equal(props('records').columns[0].format, 'text');
    assert.ok(!JSON.stringify(wrap.def).includes('unexpected'));
});

test('a custom layout keeps exactly the requested chart and header in ordinary, valid components', () => {
    for (const [groupBy, chart, heading, type] of [['stage', 'columns', 'banner', 'bar'], ['closed', 'line', 'spotlight', 'line']]) {
        const wrap = draft();
        const result = applyAddScreen(wrap, {
            name: 'Report', dashboard: { ...dashboard, groupBy, chart, heading, layout: 'stacked', framing: 'plain' },
        });
        assert.ok(!result.error, result.error);
        const nodes = wrap.def.screens[0].sections.flatMap((s) => s.children);
        const graph = nodes.find((n) => n.type === 'chart');
        assert.equal(nodes[0].props.look, heading);
        assert.equal(graph.props.chartType, type);
        assert.notEqual(graph.props.orientation, 'horizontal');
        assert.equal(graph.style.span, 12);
        assert.equal(graph.props.framed, false);
        assert.equal(nodes.at(-1).style.span, 12);
        const verdict = validateAppDefinition(wrap.def, { dataModel: wrap.dataModel });
        assert.equal(verdict.ok, true, JSON.stringify(verdict.errors));
    }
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
        [null, { chart: 'area' }], [null, { groupBy: 'closed', chart: 'bars' }], [null, { layout: 'unknown' }], [null, { framing: 'unknown' }],
        [null, { heading: { kind: 'static' } }], [null, { groupBy: undefined, chart: 'line' }],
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

const report = { tableId: dashboard.tableId, measures: ['turnover', 'volume'], groupBy: 'stage' };

function measuredDraft() {
    const wrap = draft('model');
    wrap.dataModel.measures = [
        { id: 'msr_000001', key: 'turnover', name: 'Sales', table: dashboard.tableId, agg: { fn: 'sum', field: 'amount' }, format: { style: 'currency', currency: 'EUR' } },
        { id: 'msr_000002', key: 'volume', name: 'Volume', table: 'deals', agg: { fn: 'count' } },
    ];
    return wrap;
}

test('reuses saved measures by key for the totals and the same grouped report in both visuals', () => {
    const wrap = measuredDraft();
    const result = applyAddScreen(wrap, { name: 'Report', dashboard: report });
    assert.ok(!result.error, result.error);
    const nodes = wrap.def.screens[0].sections.flatMap((s) => s.children);
    const props = (key) => nodes.find((n) => n.id === result.ids[key]).props;
    assert.equal(nodes.length, 5);
    assert.deepEqual(props('metric_1').value, { kind: 'measures', measures: ['turnover'] });
    assert.equal(props('metric_2').label, 'Volume');
    const chart = props('breakdown');
    const summary = props('summary');
    assert.deepEqual(chart.source, summary.source);
    assert.equal(chart.source.kind, 'measures');
    assert.equal(chart.valueFormat, 'auto');
    assert.equal(chart.series[0].key, report.measures[0]);
    assert.deepEqual(summary.source.measures, report.measures);
    assert.deepEqual(summary.source.by, [{ field: 'stage', as: chart.xKey }]);
    assert.deepEqual(summary.columns.map((c) => c.key), [chart.xKey, ...report.measures]);
    assert.equal(JSON.stringify(nodes).includes('amount'), false);
    const verdict = validateAppDefinition(wrap.def, { dataModel: wrap.dataModel });
    assert.equal(verdict.ok, true, JSON.stringify(verdict.errors));
});

test('a date split stays distinct from a measure named category and totals can also stand alone', () => {
    for (const groupBy of ['closed', undefined]) {
        const wrap = measuredDraft();
        wrap.dataModel.measures[0].key = 'category';
        const made = applyAddScreen(wrap, { name: 'Totals', dashboard: { ...report, measures: ['category'], groupBy } });
        assert.ok(!made.error, made.error);
        const nodes = wrap.def.screens[0].sections.flatMap((s) => s.children);
        assert.equal(nodes.length, groupBy ? 4 : 2);
        if (!groupBy) continue;
        const { source, xKey } = nodes.find((n) => n.type === 'chart').props;
        assert.notEqual(xKey, 'category');
        assert.deepEqual(source.by, [{ date: groupBy, level: 'month', as: xKey }]);
        assert.equal(source.sort[0].by, xKey);
    }
});

test('reports reject mixed sources, unknown keys, parameters and invalid time levels atomically', () => {
    for (const change of [{ measures: [] }, { measures: ['volume', 'volume'] }, { measures: ['missing'] },
        { measures: ['calc'] }, { measures: ['param'] }, { measures: ['other'] }, { measures: 'volume' },
        { columns: ['name'] }, { currency: 'USD' }, { value: 'amount' }, { groupBy: 'closed' }]) {
        const wrap = measuredDraft();
        const base = wrap.dataModel.measures[0];
        base.grain = 'year';
        wrap.dataModel.measures.push(
            { key: 'calc', calc: 'turnover - 1' }, { ...base, key: 'param', params: [{ name: 'from' }] },
            { ...base, key: 'other', table: 'elsewhere' },
        );
        const before = structuredClone(wrap);
        const result = applyAddScreen(wrap, { name: 'No', dashboard: { ...report, ...change } });
        assert.ok(result.error && result._fixHint);
        assert.deepEqual(wrap, before);
    }
});

test('screen filters use only native expressions and reach totals, chart and paged records', () => {
    const wrap = draft();
    const choices = { ...dashboard, filters: ['stage', 'name', 'closed'] };
    const made = applyAddScreen(wrap, { name: 'Funnel', dashboard: choices });
    assert.ok(!made.error, made.error);
    const nodes = wrap.def.screens[0].sections[0].children;
    const bar = nodes[1];
    assert.equal(bar.type, 'filter_bar');
    assert.equal(bar.props.target, 'variables');
    assert.deepEqual(bar.props.fields.map((f) => f.type), ['select', 'search', 'dateRange']);
    assert.deepEqual(bar.props.fields[0].options.map((opt) => opt.value), ['open', 'won']);
    const [stage, name, closed] = bar.props.fields.map((f) => 'vars.filters.' + f.name);
    for (const n of nodes.slice(2)) {
        const { filter } = n.props.value ?? n.props.source;
        assert.deepEqual(filter.map((f) => [f.field, f.op, f.value.expr]), [
            ['stage', 'eq', stage], ['name', 'contains', name], ['closed', 'gte', closed + '.from'],
            ['closed', 'lt', closed + '.to ? formatDate(dateAdd(' + closed + '.to, 1, "day"), "YYYY-MM-DD") : null'],
        ]);
    }
    const verdict = validateAppDefinition(wrap.def, { dataModel: wrap.dataModel });
    assert.equal(verdict.ok, true, JSON.stringify(verdict.errors));
    const other = applyAddScreen(wrap, { name: 'More', dashboard: choices });
    assert.ok(!other.error, other.error);
    const second = wrap.def.screens[1].sections[0].children[1].props;
    assert.notEqual(second.fields[0].name, bar.props.fields[0].name);
});

test('a report lists viewer-readable values only, with period filters and a valid drill path', () => {
    const wrap = measuredDraft();
    const spec = { ...report, filters: ['name', 'closed'], relativePeriod: true, drillBy: 'closed' };
    const made = applyAddScreen(wrap, { name: 'Analysis', dashboard: spec });
    assert.ok(!made.error, made.error);
    const nodes = wrap.def.screens[0].sections[0].children;
    const { target, fields } = nodes[1].props;
    assert.equal(target, 'screen');
    assert.equal(fields[0].type, 'dimension');
    assert.equal(fields[0].path, 'name');
    assert.equal(fields[0].measure, 'turnover');
    assert.equal(fields[0].options?.length ?? 0, 0);
    assert.equal(fields[1].type, 'relativeDate');
    assert.deepEqual(nodes.at(-2).props.drill, [{ path: 'stage' }, { date: 'closed', level: 'month' }]);
    assert.ok(!nodes.at(-1).props.drill);
    const verdict = validateAppDefinition(wrap.def, { dataModel: wrap.dataModel });
    assert.equal(verdict.ok, true, JSON.stringify(verdict.errors));
});

test('invalid filter and drill choices cannot silently change the meaning of a report', () => {
    for (const change of [
        { filters: ['name', 'name'] }, { filters: ['name', 'closed', 'stage', 'amount', 'contract'] },
        { filters: ['invoiced'] }, { filters: ['absent'] }, { filters: ['contract'] }, { filters: 'stage' },
        { filters: [{ field: 'name' }] }, { drillBy: 'stage' }, { drillBy: 'amount' }, { drillBy: 'name', groupBy: undefined },
        { drillBy: 'closed', groupBy: 'closed' }, { relativePeriod: true, filters: ['stage'] }, { relativePeriod: 'no' },
    ]) {
        const wrap = measuredDraft();
        wrap.dataModel.measures[1].grain = 'month';
        const before = structuredClone(wrap.def);
        const out = applyAddScreen(wrap, { name: 'Review', dashboard: { ...report, ...change } });
        assert.match(out.error, /Invalid dashboard\.(filters|drillBy|relativePeriod)/);
        assert.deepEqual(wrap.def, before);
    }
});
