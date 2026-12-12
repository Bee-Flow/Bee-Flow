'use strict';

/**
 * The names of one version (goLive/names.mts): every part by the name a person gave it, who a role
 * is, and one book over two versions.
 *
 * Run: cd server && node --require ./testUtils/registerFeatures.js --test appStudio/goLive/names.test.js
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const { nameBook, mergeBooks, roleValue, mappedRoleValue, isEveryoneRole, fieldValue, placeName, screenValue, actionValue } = require('./names.mts');
const { englishOf } = require('./say.mts');

const model = (over = {}) => ({
    tables: [{ id: 'tbl_1', key: 'orders', name: 'Orders', fields: [{ id: 'f_1', key: 'note', name: 'Note' }] }],
    roles: [{ key: 'admin', label: 'Administrators' }],
    ...over,
});
const def = { screens: [{ id: 's1', name: 'Deals' }, { id: 's2' }], actions: { a1: { kind: 'sequence', name: 'Send', steps: [] } } };

test('tables, fields, screens and actions by their names; a field by key or id', () => {
    const book = nameBook(def, model());
    assert.equal(fieldValue('orders', 'note', book), 'Orders › Note');
    assert.equal(fieldValue('orders', 'f_1', book), 'Orders › Note');
    assert.equal(fieldValue('gone', 'x', book), 'gone › x');
    assert.equal(englishOf(screenValue('s1', book)), 'the screen “Deals”');
    assert.equal(englishOf(screenValue('s2', book)), englishOf({ key: 'studio_golive.screen_unnamed' }));
    assert.equal(placeName('action', 'a1', book), 'Send');
    assert.equal(placeName('screen', 's2', book), null);
});

test('an action without a name is named after its button, or after the screen of the form that sends to it', () => {
    const steps = [{ kind: 'create_record', tableId: 'tbl_1', values: {} }];
    const withPlaces = {
        screens: [
            { id: 's1', name: 'Board', sections: [{ id: 'x', children: [{ id: 'b', type: 'button', props: { label: 'Quick ticket' }, onClick: 'a_btn' }] }] },
            { id: 's2', name: 'New ticket', sections: [{ id: 'y', children: [{ id: 'f', type: 'form', props: { submitLabel: 'Create', title: 'Ticket' }, onSubmit: 'a_form' }] }] },
        ],
        actions: { a_btn: { kind: 'sequence', steps }, a_form: { kind: 'sequence', steps } },
    };
    const book = nameBook(withPlaces, model());
    assert.equal(englishOf(actionValue('a_btn', book)), 'the action of the button “Quick ticket”');
    assert.equal(englishOf(actionValue('a_form', book)), 'the action of the form on “New ticket”');
    assert.equal(mergeBooks(null, book).forms.a_form, 'New ticket');
});

test('the undeclared app role is everyone only while the mapping gives it to everybody', () => {
    const plain = nameBook(def, model({ roleMapping: { default: 'app' } }));
    assert.equal(isEveryoneRole('app', plain), true);
    // Without a default nobody gets the role by opening the app (rlsGateway.resolveViewerRole).
    assert.equal(isEveryoneRole('app', nameBook(def, model())), false);
    assert.equal(englishOf(roleValue('app', plain)), englishOf({ key: 'studio_golive.role_everyone' }));
    const mappedElsewhere = nameBook(def, model({ roleMapping: { default: 'admin' } }));
    assert.equal(isEveryoneRole('app', mappedElsewhere), false);
    const declared = nameBook(def, model({ roles: [{ key: 'app', label: 'Staff' }] }));
    assert.equal(isEveryoneRole('app', declared), false);
    assert.match(englishOf(roleValue('app', declared)), /Staff/);
    assert.match(englishOf(roleValue('admin', plain)), /Administrators/);
    assert.equal(englishOf(mappedRoleValue(null, plain)), englishOf({ key: 'studio_golive.mapping_none' }));
});

test('one book over two versions: the newer name wins, a part that is gone keeps its name', () => {
    const older = nameBook({ ...def, screens: [{ id: 's1', name: 'Old deals' }, { id: 's9', name: 'Archive' }] }, model());
    const newer = nameBook(def, model({ roleMapping: { default: 'admin' } }));
    const book = mergeBooks(older, newer);
    assert.equal(book.screens.s1, 'Deals');
    assert.equal(book.screens.s9, 'Archive');
    assert.equal(book.defaultRole, 'admin');
    assert.deepEqual(mergeBooks(null, null).declared, []);
});
