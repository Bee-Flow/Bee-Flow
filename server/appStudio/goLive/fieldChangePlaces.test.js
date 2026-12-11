'use strict';

// The places that read a field, and the switch of the change route over every kind of them: a board's
// card title and columns, a record detail, a table's columns, a filter, a formula, an action, a code
// component's binding, a measure, a saved test (./fieldChangePlaces.mts, ./definitionSwitch.mts).
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { placesOf, unmovedOf, namesWord, leftAfterSwitch } = require('./fieldChangePlaces.mts');
const { switchDefinition, switchMeasures } = require('./definitionSwitch.mts');
const { fieldRefsOf } = require('./fieldRefs.mts');
const { englishOf } = require('./say.mts');

const SPEC = { tableId: 'tbl_d', tableKey: 'deals', from: { id: 'fld_t', key: 'title' }, to: { key: 'title_new' } };
const SPOT = { tableId: 'tbl_d', tableKey: 'deals', fieldId: 'fld_t', fieldKey: 'title' };
const MODEL = {
    tables: [{ id: 'tbl_d', key: 'deals', name: 'Deals', fields: [{ id: 'fld_t', key: 'title', name: 'Title' }, { id: 'fld_n', key: 'title_new', name: 'Title (nieuw)' }, { id: 'fld_s', key: 'stage' }] }],
    measures: [{ id: 'msr_1', key: 'titled', name: 'Deals with a title', table: 'tbl_d', agg: { fn: 'count' }, where: [{ field: 'title', op: 'not_empty' }] }],
};
const records = (extra = {}) => ({ kind: 'records', tableId: 'tbl_d', ...extra });

/** A definition that reads Deals › Title in every kind of place. */
function everyPlace() {
    return {
        screens: [
            { id: 'scr_pipe', name: 'Pipeline', sections: [{ id: 'sec', children: [
                { id: 'cmp_kan', type: 'kanban', props: { source: records({ filter: [{ field: 'title', op: 'contains', value: 'x' }] }), groupByField: 'stage', titleKey: 'title', subtitleKey: 'title', columns: [{ value: 'lead', label: 'Lead' }] } },
                { id: 'cmp_tbl', type: 'table', props: { data: records({ sort: [{ field: 'title' }] }), columns: [{ field: 'title', label: 'Title' }] } },
                { id: 'cmp_txt', type: 'text', props: { text: { kind: 'formula', expr: 'records.deals[0].title' } } },
                { id: 'cmp_code', type: 'code_component', props: { component: 'Timeline', values: { deals: records({ filter: [{ field: 'title', op: 'not_empty' }] }) } } },
            ] }] },
            { id: 'scr_deal', name: 'Deal', sections: [{ id: 'sec2', children: [
                { id: 'cmp_rd', type: 'record_detail', props: { source: { kind: 'record', tableId: 'tbl_d' }, fields: [{ key: 'title', label: 'Title' }, { key: 'stage', label: 'Stage' }] } },
            ] }] },
        ],
        actions: { act_rename: { name: 'Rename deal', kind: 'sequence', steps: [{ kind: 'update_record', tableId: 'tbl_d', values: { title: { kind: 'formula', expr: 'item.title' } } }] } },
        codeComponents: { Timeline: { label: 'Deal timeline', entry: 'components/Timeline/index.tsx', props: { deals: { type: 'binding', shape: { table: 'tbl_d' } } } } },
    };
}

const CODE_OLD = { Timeline: 'export default ({ deals }) => deals.map((d) => <li>{d.title}</li>);' };
const CODE_NEW = { Timeline: 'export default ({ deals }) => deals.map((d) => <li>{d.title_new}</li>);' };
const TESTS = [{ id: 't1', name: 'Rename writes the title', target: { actionId: 'act_rename' }, spec: { expect: [{ path: 'wouldWrite.items[0].values.title', op: 'is', value: 'x' }] } }];

const said = (places) => places.map((p) => `${p.kind}:${typeof p.name === 'string' ? p.name : englishOf(p.name)}`).sort();

test('every place that reads the field is named the way the person knows it', () => {
    const places = placesOf({ def: everyPlace(), model: MODEL, spot: SPOT, code: CODE_OLD, tests: TESTS });
    assert.deepEqual(said(places).sort(), [
        'action:the action “Rename deal”',
        'code:the code component “Deal timeline” on the screen “Pipeline”',
        'component:Kanban on the screen “Pipeline”',
        'component:Record detail on the screen “Deal”',
        'component:Table on the screen “Pipeline”',
        'component:Text on the screen “Pipeline”',
        'measure:the measure “Deals with a title”',
        'test:the test “Rename writes the title”',
    ].sort(), JSON.stringify(said(places)));
    assert.deepEqual(unmovedOf(places).map((p) => p.kind), ['code', 'test'], 'the code and the test are the person\'s to change');
});

test('the switch moves every place the definition and the measures read the field in', () => {
    const { definition, changed } = switchDefinition(everyPlace(), SPEC, MODEL);
    const [kanban, table, , code] = definition.screens[0].sections[0].children;
    assert.equal(kanban.props.titleKey, 'title_new', 'the card title of the board');
    assert.equal(kanban.props.subtitleKey, 'title_new');
    assert.equal(kanban.props.groupByField, 'stage', 'another field stays');
    assert.equal(kanban.props.source.filter[0].field, 'title_new');
    assert.equal(table.props.columns[0].field, 'title_new');
    assert.equal(code.props.values.deals.filter[0].field, 'title_new', 'the binding a code component holds under its values');
    assert.deepEqual(definition.screens[1].sections[0].children[0].props.fields.map((f) => f.key), ['title_new', 'stage'], 'the record detail of the deal screen');
    assert.ok(changed >= 8, `${changed} places changed`);
    assert.deepEqual(fieldRefsOf(definition, MODEL).filter((r) => r.field === 'title'), [], 'no read of the old field is left');
    const measures = switchMeasures(MODEL, SPEC);
    assert.deepEqual(measures.moved, ['msr_1']);
    assert.equal(measures.model.measures[0].where[0].field, 'title_new');
    assert.equal(MODEL.measures[0].where[0].field, 'title', 'the input is not changed');
});

test('after the switch only the code and the test are left, until they no longer name the field', () => {
    const moved = { def: switchDefinition(everyPlace(), SPEC, MODEL).definition, model: switchMeasures(MODEL, SPEC).model };
    const left = unmovedOf(placesOf({ ...moved, spot: SPOT, code: CODE_OLD, tests: TESTS }));
    assert.deepEqual(left.map((p) => p.kind), ['code', 'test']);
    assert.equal(englishOf(left[0].why), 'Its code reads the field by its column name “title”: change that in the code with Edit.');
    assert.deepEqual(unmovedOf(placesOf({ ...moved, spot: SPOT, code: CODE_NEW, tests: [] })), [], 'code that reads title_new is done');
    assert.equal(unmovedOf(placesOf({ ...moved, spot: SPOT, code: null, tests: [] })).length, 1, 'code that could not be read is not guessed done');
});

test('a word of code names the field only as a whole word', () => {
    assert.equal(namesWord('d.title_new + subtitle', 'title'), false);
    assert.equal(namesWord('row["title"]', 'title'), true);
    assert.equal(namesWord('d.title', 'title'), true);
});

test('a saved test names the field only where it reads what an action on the table wrote; a code component only where its code names it', () => {
    const def = everyPlace();
    def.actions.act_note = { name: 'Notify', kind: 'sequence', steps: [{ kind: 'send_email', to: 'x' }] };
    const tests = [
        { id: 't_other', name: 'Notify works', target: { actionId: 'act_note' }, spec: { scope: { item: { title: 'x' } }, expect: [{ path: 'wouldWrite.items[0].values.title', op: 'isEmpty' }] } },
        { id: 't_runs', name: 'Rename runs', target: { actionId: 'act_rename' }, spec: { expect: [{ path: 'steps[0].status', op: 'is', value: 'ok' }] } },
        { id: 't_write', name: 'Rename writes', target: { actionId: 'act_rename' }, spec: { expect: [{ path: 'wouldWrite.items[0].values', op: 'is', value: { title: 'x' } }] } },
    ];
    const kinds = (spot, code) => placesOf({ def, model: MODEL, spot, code, tests }).filter((p) => p.kind === 'test' || p.kind === 'code').map((p) => `${p.kind}:${p.id}`);
    assert.deepEqual(kinds(SPOT, { Timeline: 'export default ({ deals }) => <ol>{deals.length}</ol>;' }), ['test:t_write'], 'a component whose code never names the field is not listed');
    // A field keyed "value" or "status" is not named by every expectation that carries those words.
    for (const key of ['value', 'status']) assert.deepEqual(kinds({ ...SPOT, fieldKey: key }, {}), [], key);
});

test('the code components and tests the owner says they changed no longer hold the finish; a component still does', () => {
    const places = placesOf({ def: everyPlace(), model: MODEL, spot: SPOT, code: CODE_OLD, tests: TESTS });
    const left = leftAfterSwitch(places, ['code:Timeline', 'test:t1', 'component:cmp_kan']);
    assert.equal(left.some((p) => p.kind === 'code' || p.kind === 'test'), false);
    assert.ok(left.some((p) => p.id === 'cmp_kan'), 'only a code component or a test can be marked as changed');
});
