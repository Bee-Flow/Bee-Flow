'use strict';

/**
 * The warehouse words of the data model (layer, subjectFields, load): the canonicalizer stores a
 * model with the lowest version its words need and gives a raw table the owner's access alone,
 * the validator refuses what a load block or a raw table may not say, the validator of the app
 * refuses a screen bound to a raw table, and the template seed never carries a raw row.
 *
 * Run: cd server && node --test appStudio/dataModel/warehouseValidate.test.js
 */

const { test } = require('node:test');
const assert = require('node:assert/strict');

const dm = require('../dataModel');
const { modelVersionNeeded } = require('../../core/dataEngine/dataModel/warehouseWords.mts');

const RAW = {
    id: 'tbl_raw001', key: 'contacts_raw', name: 'Contacts (raw)', layer: 'raw', subjectFields: ['email'],
    fields: [
        { id: 'fld_extid1', key: 'ext_id', name: 'External id', type: 'text' },
        { id: 'fld_email1', key: 'email', name: 'E-mail', type: 'text' },
        { id: 'fld_updat1', key: 'updated', name: 'Updated', type: 'datetime' },
    ],
};
const SOURCE = {
    id: 'conn_contacts', name: 'Contacts', kind: 'rest', url: 'https://api.example.test/contacts',
    load: { target: RAW.id, strategy: 'incremental', key: ['ext_id'], cursor: { field: 'updated', kind: 'timestamp' }, schedule: { everyMinutes: 60 } },
};
const canonical = (model) => dm.canonicalizeDataModel(model).model;
const errorsOf = (model) => dm.validateDataModel(model).errors;
const withLoad = (load) => ({ ...canonical({ tables: [RAW], connectors: [SOURCE] }), connectors: [{ ...SOURCE, load }] });

test('a model with warehouse words is stored as version 2; one without them stays version 1', () => {
    const { model, repairs } = dm.canonicalizeDataModel({ tables: [RAW], connectors: [SOURCE] });
    assert.equal(model.modelVersion, 2);
    assert.ok(repairs.includes('set modelVersion=2'));
    assert.deepEqual(errorsOf(model), []);
    const plain = canonical({ tables: [{ ...RAW, layer: null, subjectFields: null }] });
    assert.equal(plain.modelVersion, 1);
    assert.ok(!('layer' in plain.tables[0]) && !('subjectFields' in plain.tables[0]), 'an empty word is dropped');
    assert.equal(modelVersionNeeded({ tables: [{ id: 't', subjectFields: ['a'] }] }), 2);
});

test('a raw table is the owner\'s alone, whatever access it was given', () => {
    const model = canonical({ tables: [{ ...RAW, access: { default: 'all', roles: { viewer: { read: 'all', create: true } }, rowFilters: {} } }] });
    assert.deepEqual(model.tables[0].access, { default: 'owner', roles: {}, rowFilters: {} });
});

test('the validator refuses a load block it does not know, and a version below what the words need', () => {
    assert.deepEqual(errorsOf(withLoad({ target: RAW.id, strategy: 'sometimes', key: [], extra: 1, schedule: { everyMinutes: 0 } })), [
        'connectors[0].load has unknown keys: extra',
        'connectors[0].load.strategy must be one of full, incremental, append, push',
        'connectors[0].load.key must list 1 to 8 fields of the target table that identify a row',
        'connectors[0].load.schedule must be { everyMinutes } with a whole number from 1 to 10080',
    ]);
    assert.ok(errorsOf(withLoad({ ...SOURCE.load, target: 'tbl_nothere' })).some((e) => /target "tbl_nothere" is not a raw table in this model\. The source "Contacts" loads into it, and a source's raw table goes with its source: remove the source in Data → Sources/.test(e)),
        'a raw table removed on its own is said plainly');
    assert.ok(errorsOf({ ...canonical({ tables: [RAW], connectors: [SOURCE] }), modelVersion: 1 }).some((e) => /need modelVersion 2/.test(e)));
    assert.ok(errorsOf({ ...canonical({ tables: [RAW] }), tables: [{ ...canonical({ tables: [RAW] }).tables[0], layer: 'gold' }] }).some((e) => /layer/.test(e)));
});

test('a load block names per field how the source writes its dates and numbers', () => {
    assert.deepEqual(errorsOf(withLoad({ ...SOURCE.load, formats: { updated: { date: 'dmy' } } })), []);
    assert.deepEqual(errorsOf(withLoad({ ...SOURCE.load, formats: { nothere: { decimal: ',' }, updated: { date: 'dd-mm' } } })), [
        'connectors[0].load.formats names "nothere", not a field of the target table',
        'connectors[0].load.formats.updated.date must be one of dmy, mdy, ymd',
    ]);
});

test('a word no load run acts on is refused, not silently ignored; a file\'s settings sit on its file block', () => {
    assert.deepEqual(errorsOf(withLoad({ ...SOURCE.load, strategy: 'full', deletes: 'tombstoneField', tombstoneField: 'gone', skipRows: 2, headerRow: true })), [
        'connectors[0].load has unknown keys: tombstoneField, skipRows, headerRow',
        'connectors[0].load.tombstone must be { field, values? }: the source\'s field that marks a deleted row',
    ]);
    assert.deepEqual(errorsOf(withLoad({ ...SOURCE.load, deletes: 'tombstoneField', tombstone: { field: 'gone' } })), []);
    const model = canonical({ tables: [RAW], connectors: [SOURCE] });
    assert.ok(errorsOf({ ...model, connectors: [{ ...model.connectors[0], kind: 'file' }] }).some((e) => /\(file\) needs file:/.test(e)));
    assert.ok(errorsOf({ ...model, connectors: [{ ...model.connectors[0], kind: 'automation' }] }).some((e) => /only for a source of kind rest, integration_tool, file, database, push$/.test(e)));
});

test('a reconcile needs a full read, and a paging block names the placeholder that takes the page', () => {
    assert.deepEqual(errorsOf(withLoad({ ...SOURCE.load, strategy: 'append', deletes: 'reconcile' })), [
        'connectors[0].load.deletes "reconcile" needs strategy "full": only a full read shows which rows the source no longer has',
    ]);
    assert.deepEqual(errorsOf(withLoad({ ...SOURCE.load, strategy: 'full', deletes: 'reconcile' })), []);
    assert.deepEqual(errorsOf(withLoad({ ...SOURCE.load, paging: { kind: 'offset', pageSize: 100 } })), [
        'connectors[0].load.paging.param names the placeholder of the connector\'s address that takes the page',
    ]);
    assert.deepEqual(errorsOf(withLoad({ ...SOURCE.load, paging: { kind: 'offset', param: 'offset', limitParam: 'limit', pageSize: 100 } })), []);
});

test('a screen bound to a raw table is refused (binding.layer_table)', () => {
    const { validateAppDefinition } = require('../validate');
    const model = canonical({ tables: [RAW], connectors: [SOURCE] });
    const def = {
        schemaVersion: 2, meta: { name: 'Raw', description: '', icon: 'LayoutGrid' }, homeScreenId: 'scr_home01',
        screens: [{
            id: 'scr_home01', name: 'Home', icon: null, showInNav: true, maxWidth: 'wide',
            sections: [{ id: 'sec_a00001', style: { padding: 4, gap: 3, background: 'none' },
                children: [{ id: 'cmp_lst001', type: 'list', props: { source: { kind: 'records', tableId: RAW.id }, titleKey: 'email' } }] }],
        }],
        actions: {},
    };
    const { errors } = validateAppDefinition(def, { dataModel: model, datasets: [] });
    assert.ok(errors.some((e) => e.code === 'binding.layer_table'), JSON.stringify(errors));
});

test('a template seed never carries a row of a raw table', () => {
    const { normalizeSeed } = require('../templateCapture');
    const model = canonical({ tables: [RAW, { id: 'tbl_cust01', key: 'customers', name: 'Customers', fields: [{ id: 'fld_name01', key: 'name', name: 'Name', type: 'text' }] }] });
    const out = normalizeSeed(model, { [RAW.id]: [{ ext_id: 'k1', email: 'p@example.test' }], tbl_cust01: [{ name: 'Ann' }] }, 50);
    assert.ok(!JSON.stringify(out.seed).includes('p@example.test'));
    assert.deepEqual(out.dropped.tables, [RAW.id]);
});

test('notPersonal: a column a person declared not personal is a field of the table, once, and never a subject field too', () => {
    const withNp = (np) => canonical({ tables: [{ ...RAW, notPersonal: np }], connectors: [SOURCE] });
    assert.deepEqual(errorsOf(withNp(['updated'])), []);
    assert.equal(withNp(['updated']).modelVersion, 2);
    const errs = errorsOf(withNp(['updated', 'updated', 'nothere', 'email']));
    assert.ok(errs.some((e) => /notPersonal names "nothere", not a field/.test(e)), errs.join('\n'));
    assert.ok(errs.some((e) => /notPersonal names a field twice/.test(e)));
    assert.ok(errs.some((e) => /notPersonal names "email", which subjectFields marks as personal/.test(e)));
    assert.ok(errorsOf(withNp('updated')).some((e) => /notPersonal must be a list/.test(e)));
});
