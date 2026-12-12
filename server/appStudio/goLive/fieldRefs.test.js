'use strict';

/**
 * Field references (goLive/fieldRefs.mts) and the formula type check
 * (validate/formulaFieldTypes.mts): which screens, actions and formulas use a field, and a text
 * field used as a number is an error at publish and a warning on a save.
 *
 * Run: cd server && node --require ./testUtils/registerFeatures.js --test appStudio/goLive/fieldRefs.test.js
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const { fieldRefsOf, refsByField, screensOfRefs } = require('./fieldRefs.mts');
const { formulaFieldTypeFindings } = require('../validate/formulaFieldTypes.mts');
const { validateAppDefinition } = require('../validate');
const { sampleDef, sampleModel, variant } = require('./goLive.testkit');

test('bindings, columns, steps and formulas are indexed per field', () => {
    const byField = refsByField(fieldRefsOf(sampleDef(), sampleModel()));
    const vias = (k) => (byField.get(k) || []).map((r) => `${r.via}@${r.screenId || r.actionId}`).sort();
    assert.deepEqual(vias('orders.status'), ['binding@scr_orders', 'column@scr_orders', 'step@act_approve']);
    assert.deepEqual(vias('orders.amount'), ['column@scr_orders', 'formula@scr_orders']);
    assert.deepEqual(vias('orders.note'), ['step@act_intake']);
});

test('a reference inside an action counts for every screen that wires the action', () => {
    const refs = refsByField(fieldRefsOf(sampleDef(), sampleModel())).get('orders.status');
    assert.deepEqual(screensOfRefs(sampleDef(), refs), ['scr_orders']);
});

test('records.<table>.*.<field> in a formula anywhere is a reference to that table', () => {
    const v = variant((d) => { d.screens[1].sections[0].children.push({ id: 'txt_sum', type: 'text', props: { text: { kind: 'formula', expr: 'sum(map(records.tbl_orders, it.amount)) + records.tbl_orders[0].note' } } }); });
    const refs = fieldRefsOf(v.def, v.model).filter((r) => r.nodeId === 'txt_sum');
    assert.deepEqual(refs.map((r) => `${r.table}.${r.field}`), ['orders.note']);
});

test('a formula that uses a text field as a number is found; a number field is not', () => {
    const v = variant((d) => {
        d.screens[0].sections[0].children[0].props.columns.push({ label: 'Bad', value: { kind: 'formula', expr: 'item.status * 2' } });
    });
    const found = formulaFieldTypeFindings(v.def, v.model);
    assert.deepEqual(found.map((f) => `${f.table}.${f.field}:${f.type}@${f.screenId}`), ['orders.status:text@scr_orders']);
    assert.deepEqual(formulaFieldTypeFindings(sampleDef(), sampleModel()), []);
});

test('the type check is an error at publish and a warning on a save', () => {
    const v = variant((d) => {
        d.screens[0].sections[0].children[0].props.columns.push({ label: 'Bad', value: { kind: 'formula', expr: 'item.note - 1' } });
    });
    const publish = validateAppDefinition(v.def, { dataModel: v.model, datasets: [] });
    const save = validateAppDefinition(v.def, { dataModel: v.model, datasets: [], dataRefsAsWarnings: true });
    assert.ok(publish.errors.some((e) => e.code === 'formula.text_as_number' && /orders\.note/.test(e.message)), JSON.stringify(publish.errors));
    assert.ok(!save.errors.some((e) => e.code === 'formula.text_as_number'));
    assert.ok(save.warnings.some((w) => w.code === 'formula.text_as_number'));
});

test('every definition of the compatibility corpus, read against its own model, names only fields its tables have', () => {
    // A publication made before the model was stamped on it is read against the model of today:
    // a reference to something that was never a field (a chart's output column, a thread's events
    // field taken for one of its messages) would make "Make this version live" refuse it.
    const { corpusNames, readCorpus } = require('../compat/corpus.mts');
    const { missingFields } = require('./rollback.mts');
    const refused = corpusNames().map((n) => [n, readCorpus(n)])
        .filter(([, e]) => e.dataModel && Array.isArray(e.dataModel.tables))
        .map(([n, e]) => [n, missingFields(e.definition, null, e.dataModel).map((m) => `${m.table}.${m.field}`)])
        .filter(([, missing]) => missing.length);
    assert.deepEqual(refused, []);
});
