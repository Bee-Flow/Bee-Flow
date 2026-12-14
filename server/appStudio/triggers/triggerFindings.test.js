'use strict';

/**
 * The checks of a draft's record triggers (./triggerFindings.mts): two triggers on the same
 * change of a table, and a trigger whose action writes its own table, are named; a draft
 * without such triggers has nothing to say.
 *
 * Run: cd server && node --require ./testUtils/registerFeatures.js --test appStudio/triggers/triggerFindings.test.js
 */

const test = require('node:test');
const assert = require('node:assert/strict');

const { triggerFindings, writesOf } = require('./triggerFindings.mts');

const lit = (value) => ({ kind: 'static', value });
const MODEL = { tables: [{ id: 'tbl_orders', key: 'orders', name: 'Orders', fields: [] }, { id: 'tbl_log', key: 'log', name: 'Log', fields: [] }] };
const note = { kind: 'sequence', name: 'Note it', steps: [{ kind: 'set_variable', name: 'v', value: lit(1) }] };
const logIt = { kind: 'sequence', name: 'Log it', steps: [{ kind: 'create_record', tableId: 'tbl_log', values: {} }] };
const bump = { kind: 'sequence', name: 'Bump', steps: [{ kind: 'call_action', actionId: 'act_inner' }] };
const inner = { kind: 'sequence', name: 'Inner', steps: [{ kind: 'update_record', tableId: 'tbl_orders', recordId: lit('x'), values: {} }] };
const quiet = { kind: 'sequence', steps: [{ kind: 'set_variable', name: 'v', value: lit(2) }] };
const def = (triggers) => ({ schemaVersion: 3, actions: { act_note: note, act_log: logIt, act_bump: bump, act_inner: inner, act_quiet: quiet }, triggers });

test('two triggers on the same change of a table are named, by their actions and the table', () => {
    const found = triggerFindings(def([
        { id: 'trg_a', kind: 'record', actionId: 'act_note', tableId: 'tbl_orders', on: ['create'] },
        { id: 'trg_b', kind: 'record', actionId: 'act_log', tableId: 'tbl_orders', on: ['create', 'delete'] },
    ]), MODEL);
    assert.deepEqual(found.map((f) => [f.code, f.event, f.triggers]), [['trigger_twice', 'create', ['trg_a', 'trg_b']]]);
    assert.deepEqual(found[0].values, { table: 'Orders', actions: 'Note it, Log it' });
    assert.equal(found[0].key, 'studio_tests.trigger_twice_create');
});

test('a trigger whose action writes its own table, also through a called action, is named', () => {
    assert.deepEqual(writesOf(def([]), 'act_bump'), [{ tableId: 'tbl_orders', event: 'update' }]);
    const found = triggerFindings(def([{ id: 'trg_loop', kind: 'record', actionId: 'act_bump', tableId: 'tbl_orders', on: ['update'] }]), MODEL);
    assert.deepEqual(found.map((f) => [f.code, f.triggers, f.values]), [['trigger_writes_own_table', ['trg_loop'], { table: 'Orders', action: 'Bump' }]]);
    // On another event, or on another table, it starts nothing again.
    assert.deepEqual(triggerFindings(def([{ id: 'trg_ok', kind: 'record', actionId: 'act_bump', tableId: 'tbl_orders', on: ['create'] }]), MODEL), []);
    assert.deepEqual(triggerFindings(def([{ id: 'trg_ok', kind: 'record', actionId: 'act_log', tableId: 'tbl_orders', on: ['create'] }]), MODEL), []);
});

test('an action without a name is never named by its id: the line says how many triggers there are', () => {
    const found = triggerFindings(def([
        { id: 'trg_a', kind: 'record', actionId: 'act_quiet', tableId: 'tbl_orders', on: ['create'] },
        { id: 'trg_b', kind: 'record', actionId: 'act_note', tableId: 'tbl_orders', on: ['create'] },
    ]), MODEL);
    assert.deepEqual(found.map((f) => [f.key, f.values]), [['studio_tests.trigger_twice_create_count', { table: 'Orders', count: '2' }]]);
    assert.ok(!JSON.stringify(found.map((f) => [f.text, f.values])).includes('act_'), 'no id in what a person reads');
});

test('a switched-off trigger, and a draft without triggers, say nothing', () => {
    assert.deepEqual(triggerFindings(def([]), MODEL), []);
    assert.deepEqual(triggerFindings(def([
        { id: 'trg_a', kind: 'record', actionId: 'act_note', tableId: 'tbl_orders', on: ['create'] },
        { id: 'trg_b', kind: 'record', actionId: 'act_log', tableId: 'tbl_orders', on: ['create'], enabled: false },
    ]), MODEL), []);
});
