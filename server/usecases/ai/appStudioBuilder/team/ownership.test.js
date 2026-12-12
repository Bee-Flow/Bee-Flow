'use strict';
/**
 * Who may write which part of an app during a team run (./ownership.mts): the registry's rules,
 * and the check of one change against it.
 * Run: cd server && node --test usecases/ai/appStudioBuilder/team/ownership.test.js
 */

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { Ownership, COORDINATOR, MODEL_CLAIM, CODE_CLAIM, changedClaims, checkChange, claimLabel } = require('./ownership.mts');

const start = () => ({
    schemaVersion: 2, meta: { name: 'Shop' }, theme: { primary: '#000' },
    screens: [{ id: 'scr_orders', name: 'Orders', sections: [] }, { id: 'scr_stock', name: 'Stock', sections: [] }],
    actions: { act_old: { kind: 'toast', message: 'Old' } },
});
const withSection = (def, screenId, name) => ({ ...def, screens: def.screens.map((s) => (s.id === screenId ? { ...s, sections: [...s.sections, { id: `sec_${name}`, name }] } : s)) });

function registry() {
    const reg = new Ownership(start());
    assert.deepEqual(reg.assign('orders', 'the agent "Orders"', ['screen:scr_orders']), []);
    assert.deepEqual(reg.assign('stock', 'the agent "Stock"', ['screen:scr_stock']), []);
    return reg;
}

test('a part handed to an agent is that agent\'s; the app\'s settings, the list of screens and what nobody was given are the coordinator\'s', () => {
    const reg = registry();
    assert.equal(reg.ownerOf('screen:scr_orders'), 'orders');
    assert.equal(reg.ownerOf('app'), COORDINATOR);
    assert.equal(reg.ownerOf('order'), COORDINATOR);
    assert.equal(reg.ownerOf('action:act_old'), COORDINATOR, 'an action that existed and was handed to nobody');
    assert.equal(reg.ownerOf('action:act_new'), null, 'an action that does not exist yet has no owner');
    assert.equal(reg.ownerOf('model:tbl_x'), COORDINATOR, 'the data model without a data agent');
    reg.assign('data', 'the agent "Data model"', [MODEL_CLAIM]);
    assert.equal(reg.ownerOf('model:tbl_x'), 'data');
});

test('a part is handed out once: a second agent does not get it, and nobody gets the app\'s settings or the list of screens', () => {
    const reg = registry();
    assert.deepEqual(reg.assign('stock', 'the agent "Stock"', ['screen:scr_orders']), ['screen:scr_orders']);
    assert.equal(reg.ownerOf('screen:scr_orders'), 'orders');
    assert.deepEqual(reg.assign('orders', 'the agent "Orders"', ['app', 'order']), ['app', 'order']);
    assert.equal(reg.ownerOf('app'), COORDINATOR);
});

test('a change inside the agent\'s own screen passes; the same change on another agent\'s screen is refused with the owner\'s name', () => {
    const reg = registry();
    const def = start();
    assert.equal(checkChange(reg, 'orders', def, withSection(def, 'scr_orders', 'mine')), null);
    const refusal = checkChange(reg, 'orders', def, withSection(def, 'scr_stock', 'theirs'));
    assert.equal(refusal.code, 'not_your_part');
    assert.equal(refusal.part, 'screen:scr_stock');
    assert.equal(refusal.error, 'Not applied: the screen "Stock" (scr_stock) belongs to the agent "Stock", not to you. Nothing of this call was kept.');
    assert.match(refusal._fixHint, /app_ask_coordinator/);
});

test('a new action becomes the agent\'s that makes it first; a second agent that writes it is refused', () => {
    const reg = registry();
    const def = start();
    const made = { ...def, actions: { ...def.actions, act_save: { kind: 'toast', message: 'Saved' } } };
    assert.equal(checkChange(reg, 'orders', def, made), null);
    assert.equal(reg.ownerOf('action:act_save'), 'orders');
    const changed = { ...made, actions: { ...made.actions, act_save: { kind: 'toast', message: 'Other' } } };
    assert.equal(checkChange(reg, 'stock', made, changed).owner, 'the agent "Orders"');
    // An action that was there before the run is the coordinator's until it is handed out.
    const old = { ...def, actions: { act_old: { kind: 'toast', message: 'Changed' } } };
    assert.equal(checkChange(reg, 'orders', def, old).owner, 'the coordinator');
});

test('only the coordinator adds a screen or changes the app\'s settings; a refused change claims nothing', () => {
    const reg = registry();
    const def = start();
    const added = { ...def, screens: [...def.screens, { id: 'scr_new', name: 'New', sections: [] }], actions: { ...def.actions, act_also: { kind: 'toast', message: 'x' } } };
    const refusal = checkChange(reg, 'orders', def, added);
    assert.equal(refusal.owner, 'the coordinator');
    assert.equal(reg.ownerOf('action:act_also'), null, 'the action of the refused call was not claimed');
    assert.equal(checkChange(reg, COORDINATOR, def, added), null);
    assert.equal(reg.ownerOf('screen:scr_new'), COORDINATOR);
    assert.equal(checkChange(reg, 'orders', def, { ...def, theme: { primary: '#f00' } }).part, 'app');
});

test('the schema version alone is no write to the app\'s settings; the code keys of the app part are the code agent\'s', () => {
    const reg = registry();
    const def = start();
    assert.deepEqual(changedClaims(def, { ...def, schemaVersion: 3 }), []);
    assert.equal(checkChange(reg, 'orders', def, { ...withSection(def, 'scr_orders', 'named'), schemaVersion: 3 }), null);
    const pinned = { ...def, code: { build: 'b1' }, codeComponents: { Planner: { entry: 'components/Planner/index.tsx' } } };
    assert.deepEqual(changedClaims(def, pinned), [CODE_CLAIM]);
    assert.equal(checkChange(reg, 'orders', def, pinned).part, CODE_CLAIM);
    reg.assign('code', 'the agent "Code components"', [CODE_CLAIM]);
    assert.equal(checkChange(reg, 'code', def, pinned), null);
    assert.equal(checkChange(reg, 'code', def, { ...pinned, theme: { primary: '#f00' } }).part, 'app', 'the rest of the app part stays the coordinator\'s');
});

test('a claim reads as words a person understands', () => {
    const def = start();
    assert.equal(claimLabel('screen:scr_orders', def), 'the screen "Orders" (scr_orders)');
    assert.equal(claimLabel('action:act_old', def), 'the action act_old');
    assert.equal(claimLabel(MODEL_CLAIM, def), 'the data model (tables, fields, rows, datasets)');
    assert.equal(claimLabel('order', def), 'the list and order of the screens');
});
