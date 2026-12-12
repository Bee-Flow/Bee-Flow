/**
 * The validator of a table's derive rules (deriveValidate.mts), alone and through
 * validateDataModel: what a rule may write and read, every kind's own shape, and that a table
 * without rules says nothing.
 *
 * Run: cd server && node --require ./testUtils/registerFeatures.js --test appStudio/derive/deriveValidate.test.js
 */

'use strict';

process.env.NODE_ENV = 'test';

const test = require('node:test');
const assert = require('node:assert/strict');

const { deriveRuleErrors, codeRefusal } = require('./deriveValidate.mts');
const { MAX_DERIVE_RULES } = require('./deriveShape.mts');
const { validateDataModel, canonicalizeDataModel } = require('../dataModel');
const { DATA_VOCABULARY_MARKS } = require('../../core/dataEngine/dataModel/vocabularySince');

const SUPPLIERS = {
    id: 'tbl_sup00001', key: 'suppliers', name: 'Suppliers',
    fields: [{ id: 'fld_supname1', key: 'name', name: 'Name', type: 'text' }, { id: 'fld_supcity1', key: 'city', name: 'City', type: 'number' }],
};
const FIELDS = [
    { id: 'fld_code0001', key: 'code', name: 'Code', type: 'text' },
    { id: 'fld_desc0001', key: 'description', name: 'Description', type: 'text' },
    { id: 'fld_supp0001', key: 'supplier', name: 'Supplier', type: 'text' },
    { id: 'fld_spds0001', key: 'speeds', name: 'Speeds', type: 'number', subtype: 'integer' },
    { id: 'fld_catg0001', key: 'category', name: 'Category', type: 'select', options: ['bike', 'tyre', 'other'] },
    { id: 'fld_ebik0001', key: 'ebike', name: 'Electric', type: 'bool' },
    { id: 'fld_bran0001', key: 'brand', name: 'Brand', type: 'text' },
    { id: 'fld_file0001', key: 'file_name', name: 'File', type: 'text' },
    { id: 'fld_need0001', key: 'needed', name: 'Needed', type: 'text', required: true },
    { id: 'fld_numb0001', key: 'nr', name: 'Nr', type: 'autonumber', unique: true },
    { id: 'fld_calc0001', key: 'calc', name: 'Calc', type: 'computed', computed: { expr: 'speeds * 2', type: 'number' } },
    { id: 'fld_suprel01', key: 'supplier_ref', name: 'Supplier link', type: 'relation', relation: { table: SUPPLIERS.id } },
    { id: 'fld_supmany1', key: 'supplier_many', name: 'Suppliers', type: 'relation', relation: { table: SUPPLIERS.id, many: true } },
];
const table = (derive) => ({ id: 'tbl_prc00001', key: 'prices', name: 'Prices', fields: FIELDS, derive });
const ctx = (connectors = []) => ({ tablesById: new Map([[SUPPLIERS.id, SUPPLIERS], ['tbl_prc00001', table()]]), connectors });
const errs = (rules, connectors) => deriveRuleErrors(table(rules), 't', ctx(connectors));
const regex = (extra = {}) => ({ id: 'dr_speeds01', kind: 'regex', target: 'speeds', from: 'description', patterns: ['(\\d+)\\s?SPD'], ...extra });

test('no rules, null or an empty list: nothing to say', () => {
    assert.deepEqual(errs(undefined), []);
    assert.deepEqual(errs(null), []);
    assert.deepEqual(errs([]), []);
});

test('one valid rule of every kind passes', () => {
    const rules = [
        regex(),
        { id: 'dr_categ001', kind: 'keywords', target: 'category', from: 'description', cases: [{ value: 'bike', patterns: ['\\bBIKE\\b'] }], otherwise: 'other' },
        { id: 'dr_brand001', kind: 'split', target: 'brand', from: 'description', separator: ' ', position: 0 },
        { id: 'dr_mapped01', kind: 'map', target: 'file_name', from: 'supplier', values: { N: 'North' }, splitBy: '+', join: ', ' },
        { id: 'dr_expr0001', kind: 'expr', target: 'ebike', expr: 'regexMatch(description, "WH") && speeds > 0' },
        { id: 'dr_code0001', kind: 'code', targets: ['brand'], code: 'function derive(row) { return { brand: String(row.description || "").split(" ")[0] }; }' },
        { id: 'dr_link0001', kind: 'link', target: 'supplier_ref', from: 'supplier', table: SUPPLIERS.id, matchField: 'name' },
    ];
    assert.deepEqual(errs(rules), []);
});

test('the list itself: a list of at most the limit, on a table with its own rows', () => {
    assert.match(errs('x')[0], /must be a list of at most 40 rules/);
    assert.match(errs(Array.from({ length: MAX_DERIVE_RULES + 1 }, (_, i) => regex({ id: `dr_r${String(i).padStart(6, '0')}` })))[0], /at most 40/);
    const linked = { ...table([regex()]), source: { kind: 'datatable', datatableId: 'tbl_x', mode: 'read' } };
    assert.match(deriveRuleErrors(linked, 't', ctx())[0], /only a table with its own rows/);
});

test('ids: the dr_ shape, each once', () => {
    assert.match(errs([regex({ id: 'rule1' })])[0], /id must be dr_/);
    assert.match(errs([regex(), regex()])[0], /used twice/);
    assert.match(errs([regex({ kind: 'magic' })])[0], /kind must be one of regex, keywords/);
    assert.match(errs([regex({ pattern: 'x' })])[0], /unknown keys for a regex rule: pattern/);
});

test('a target is a stored plain field, not required, unique, computed or an autonumber', () => {
    assert.match(errs([regex({ target: 'nope' })])[0], /is not a field of the table/);
    assert.match(errs([regex({ target: 'calc' })])[0], /\(computed\) cannot be written by a rule/);
    assert.match(errs([regex({ target: 'nr' })])[0], /\(autonumber\) cannot be written/);
    assert.match(errs([regex({ target: 'supplier_ref' })])[0], /\(relation\) cannot be written/);
    assert.match(errs([regex({ target: 'needed' })])[0], /required or unique/);
    assert.match(errs([regex({ target: 'description' })])[0], /from and target are the same field/);
});

test('a target is never a field the table\'s mailbox import matches on or fills from the file, and the sentence says why', () => {
    const mailbox = (fileImport) => [{ id: 'conn_mail01', kind: 'mailbox', fileImport: { tableId: 'tbl_prc00001', ...fileImport } }];
    assert.match(errs([regex({ target: 'brand' })], mailbox({ matchOn: ['code', 'brand'] }))[0], /"brand" is what the mailbox import matches rows on, and a rule that wrote it would change which stored row/);
    assert.match(errs([regex({ target: 'brand' })], mailbox({ columns: { brand: 'Brand' } }))[0], /"brand" is filled from the file by the mailbox import/);
    assert.match(errs([regex({ target: 'file_name' })], mailbox({ fileNameField: 'file_name' }))[0], /filled from the file/);
    assert.deepEqual(errs([regex()], mailbox({ matchOn: ['code'], columns: { description: 'Product text' } })), []);
    // Another table's import reserves nothing here.
    assert.deepEqual(errs([regex({ target: 'brand' })], [{ id: 'c', kind: 'mailbox', fileImport: { tableId: 'tbl_other001', matchOn: ['brand'] } }]), []);
});

test('a rule reads a stored field, or the target of an earlier rule', () => {
    assert.match(errs([regex({ from: 'nope' })])[0], /from "nope" is not a field/);
    assert.match(errs([regex({ from: 'supplier_many' })])[0], /has no stored value a rule can read/);
    assert.match(errs([regex({ from: undefined })])[0], /needs from/);
    // The database fills a stored computed field after the write, so a rule reading it would see the old value.
    const stored = { ...table([]), fields: FIELDS.map((f) => (f.key === 'calc' ? { ...f, computed: { ...f.computed, stored: true } } : f)) };
    const storedErrs = (rules) => deriveRuleErrors({ ...stored, derive: rules }, 't', ctx());
    assert.match(storedErrs([regex({ from: 'calc' })])[0], /from "calc" is computed by the database after the write; read its inputs instead/);
    assert.match(storedErrs([regex({ when: { field: 'calc', op: 'isNotNull' } })])[0], /when\.field "calc" is computed/);
    assert.match(storedErrs([{ id: 'dr_expr0001', kind: 'expr', target: 'speeds', expr: 'calc + 1' }])[0], /expr reads "calc", which is computed by the database after the write/);
    const later = [
        { id: 'dr_first001', kind: 'keywords', target: 'category', from: 'brand', cases: [{ value: 'bike', patterns: ['x'] }] },
        { id: 'dr_second01', kind: 'split', target: 'brand', from: 'description', separator: ' ', position: 0 },
    ];
    assert.match(errs(later)[0], /reads "brand", which this rule or a later one fills: put the rule that fills it first/);
    assert.deepEqual(errs([later[1], later[0]]), [], 'in order it is fine');
});

test('when: a field, an operator and the value it needs', () => {
    assert.deepEqual(errs([regex({ when: { field: 'supplier', op: 'eq', value: 'North' } })]), []);
    assert.deepEqual(errs([regex({ when: { field: 'supplier', op: 'isNotNull' } })]), []);
    assert.deepEqual(errs([regex({ when: { field: 'description', op: 'matches', value: '^TORVEL' } })]), []);
    assert.match(errs([regex({ when: { field: 'supplier', op: 'like', value: 'x' } })])[0], /when.op must be one of matches, eq, neq, in, isNull, isNotNull/);
    assert.match(errs([regex({ when: { field: 'supplier', op: 'matches', value: '(?=x)' } })])[0], /when.value: look-ahead/);
    assert.match(errs([regex({ when: { field: 'supplier', op: 'in', value: [] } })])[0], /when.value must list/);
    assert.match(errs([regex({ when: { field: 'nope', op: 'isNull' } })])[0], /when.field "nope" is not a field/);
    assert.match(errs([regex({ when: 'x' })])[0], /when must be \{ field, op, value\? \}/);
});

test('patterns are the RE2 subset, and the refusal names the problem', () => {
    assert.match(errs([regex({ patterns: ['(\\d+)(?!\\s?MAX)'] })])[0], /patterns\[0\]: look-ahead and look-behind are not supported/);
    assert.match(errs([regex({ patterns: ['(a)\\1'] })])[0], /back-references/);
    assert.match(errs([regex({ patterns: ['(a+)+'] })])[0], /repeated group/);
    assert.match(errs([regex({ patterns: [] })])[0], /patterns must list 1 to 20 patterns/);
    assert.match(errs([regex({ flags: 'g' })])[0], /flags must be a text of i, m and s/);
    assert.deepEqual(errs([regex({ flags: '' })]), [], 'an empty flags text is the exact-case choice');
    assert.match(errs([regex({ group: -1 })])[0], /group must be a whole number/);
    assert.match(errs([regex({ pick: 'median' })])[0], /pick must be one of first, max, min, sum, count, join/);
    assert.match(errs([regex({ range: [5, 1] })])[0], /range must be \[min, max\]/);
    assert.match(errs([regex({ otherwise: { a: 1 } })])[0], /otherwise must be/);
});

test('keywords, split, map and expr: their own shapes', () => {
    const kw = (extra) => ({ id: 'dr_categ001', kind: 'keywords', target: 'category', from: 'description', cases: [{ value: 'bike', patterns: ['BIKE'] }], ...extra });
    assert.match(errs([kw({ cases: [] })])[0], /cases must list 1 to 100/);
    assert.match(errs([kw({ cases: [{ patterns: ['x'] }] })])[0], /cases\[0\] must be \{ value, patterns \}/);
    assert.match(errs([kw({ cases: [{ value: 'a', patterns: ['('] }] })])[0], /cases\[0\].patterns\[0\]: the pattern is not a valid regular expression/);
    const split = (extra) => ({ id: 'dr_brand001', kind: 'split', target: 'brand', from: 'description', separator: ' ', position: 0, ...extra });
    assert.match(errs([split({ separator: '' })])[0], /separator must be a text/);
    assert.match(errs([split({ position: 1.5 })])[0], /position must be a whole number/);
    assert.match(errs([split({ trim: 'yes' })])[0], /trim must be true or false/);
    const map = (extra) => ({ id: 'dr_mapped01', kind: 'map', target: 'brand', from: 'supplier', values: { N: 'North' }, ...extra });
    assert.match(errs([map({ values: {} })])[0], /values must map 1 to 500 codes/);
    assert.match(errs([map({ values: { a: { b: 1 } } })])[0], /values must map/);
    const expr = (e) => ({ id: 'dr_expr0001', kind: 'expr', target: 'brand', expr: e });
    assert.match(errs([expr('upper(')])[0], /^t\.derive\[0\]: expr: /);
    assert.match(errs([expr('regexExtract(description, "(?<=x)y")')])[0], /look-ahead and look-behind/);
    assert.match(errs([expr('')])[0], /expr must be a formula/);
    assert.match(errs([expr(`"${'a'.repeat(2001)}"`)])[0], /longer than 2000/);
});

test('code: targets, and the checks of an app code step (syntax, blocked code, no bridges)', () => {
    const code = (c, extra = {}) => ({ id: 'dr_code0001', kind: 'code', targets: ['brand'], code: c, ...extra });
    assert.deepEqual(errs([code('function derive(row) { return { brand: "x" }; }')]), []);
    assert.match(errs([code('function derive(row) { return {')])[0], /syntax error at line 1/);
    assert.match(errs([code('function derive(row) { return ctx.http("https://example.com"); }')])[0], /no network, integrations or database/);
    assert.match(errs([code('function derive(row) { return eval("1"); }')])[0], /stopped/);
    assert.match(errs([code('x'.repeat(20001))])[0], /the most a rule holds is 20000/);
    assert.match(errs([code('')])[0], /code must hold a function derive\(row\)/);
    assert.match(errs([code('function derive(r) { return {}; }', { targets: [] })])[0], /targets must list 1 to 20 different fields/);
    assert.match(errs([code('function derive(r) { return {}; }', { targets: ['calc'] })])[0], /\(computed\) cannot be written/);
    assert.match(errs([code('function derive(r) { return {}; }', { target: 'brand' })])[0], /names its fields in targets, not target/);
    assert.equal(codeRefusal('function derive(row) { return { a: 1 }; }'), null);
    const six = Array.from({ length: 6 }, (_, i) => code('function derive(r) { return {}; }', { id: `dr_code000${i}` }));
    assert.match(errs(six).at(-1), /more than 5 code rules/);
});

test('link: a single relation to an own-storage table, matched on one of its text fields', () => {
    const link = (extra = {}) => ({ id: 'dr_link0001', kind: 'link', target: 'supplier_ref', from: 'supplier', table: SUPPLIERS.id, matchField: 'name', ...extra });
    assert.deepEqual(errs([link({ create: false })]), []);
    assert.match(errs([link({ target: 'supplier_many' })])[0], /must be a single relation field/);
    assert.match(errs([link({ target: 'brand' })])[0], /must be a single relation field/);
    assert.match(errs([link({ table: 'tbl_missing1' })])[0], /table must be the id of a table of this app/);
    assert.match(errs([link({ matchField: 'city' })])[0], /matchField must be a text field of table "suppliers"/);
    assert.match(errs([link({ create: 'yes' })])[0], /create must be true or false/);
    const linkedTable = { ...SUPPLIERS, source: { kind: 'datatable', datatableId: 'tbl_dt000001', mode: 'read' } };
    const c = { tablesById: new Map([[SUPPLIERS.id, linkedTable]]), connectors: [] };
    assert.match(deriveRuleErrors(table([link()]), 't', c)[0], /is a linked table; a rule can only add rows to a table of the app itself/);
});

// ── Through the data model ──────────────────────────────────────────────────

const model = (derive, connectors) => ({
    modelVersion: 1,
    tables: [{ ...table(derive), fields: FIELDS.filter((f) => f.key !== 'calc') }, SUPPLIERS],
    ...(connectors ? { connectors } : {}),
});

test('validateDataModel refuses a model with a bad rule and accepts one with good rules', () => {
    assert.deepEqual(validateDataModel(model([regex()])).errors, []);
    const bad = validateDataModel(model([regex({ patterns: ['(?=a)'] })])).errors;
    assert.equal(bad.length, 1);
    assert.match(bad[0], /^tables\[0\]\.derive\[0\]: patterns\[0\]: look-ahead/);
    assert.deepEqual(validateDataModel(model(undefined)).errors, [], 'a table without rules is untouched');
});

test('canonicalize keeps the rules as they are, and drops a null', () => {
    const rules = [regex()];
    const { model: out } = canonicalizeDataModel(model(rules));
    assert.deepEqual(out.tables[0].derive, rules);
    assert.equal('derive' in canonicalizeDataModel(model(null)).model.tables[0], false);
    assert.equal('derive' in canonicalizeDataModel({ modelVersion: 1, tables: [SUPPLIERS] }).model.tables[0], false);
});

test('the table option is marked in the data vocabulary since version 3', () => {
    const mark = DATA_VOCABULARY_MARKS.tableOptions.derive;
    assert.equal(mark.since, 3);
    assert.match(mark.shape, /kind/);
    assert.match(mark.description, /mailbox/i);
});

test('onlyOnWrite is true, on an expr rule that copies one field of the table', () => {
    const copy = (over) => [{ id: 'dr_copy0001', kind: 'expr', target: 'brand', expr: 'supplier', ...over }];
    assert.deepEqual(errs(copy({ onlyOnWrite: true })), []);
    for (const bad of [copy({ onlyOnWrite: false }), copy({ onlyOnWrite: true, expr: 'supplier + "x"' })]) {
        assert.match(errs(bad)[0], /onlyOnWrite is true, on a rule whose expr is the key of one field of the table/);
    }
    assert.match(errs([{ id: 'dr_regx0001', kind: 'regex', target: 'brand', from: 'description', patterns: ['x'], onlyOnWrite: true }])[0], /unknown keys for a regex rule: onlyOnWrite/);
});
