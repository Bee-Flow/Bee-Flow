'use strict';

/**
 * The history table of a model table goes with its setting (migrationHistory.mts): a plan that
 * switches history off or removes the model table drops `_bf_hist_<tableId>`; a plan that keeps or
 * switches on history, removes a table of another layer, leaves the table out of its scope or
 * retains what a release drops (a Solution-stage deploy) drops no history table.
 *
 * Run: cd server && node --test core/dataEngine/dataModel/migrationHistory.test.js
 */

const { test } = require('node:test');
const assert = require('node:assert/strict');

const { migrationPlan } = require('./migrationPlan');

const fields = [{ id: 'fld_code01', key: 'code', name: 'Code', type: 'text' }, { id: 'fld_region', key: 'region', name: 'Region', type: 'text' }];
const things = (history) => ({ id: 'tbl_cus091', key: 'customers', name: 'Customers', layer: 'model', fields, ...(history ? { history: { columns: ['region'] } } : {}) });
const notes = { id: 'tbl_app001', key: 'notes', name: 'Notes', fields };
const model = (...tables) => ({ modelVersion: 2, tables });
const DROP = 'DROP TABLE IF EXISTS "_bf_hist_tbl_cus091"';
const drops = (before, after, opts = {}) => migrationPlan(before, after, { dialect: 'pg', ...opts }).filter((s) => s.includes('_bf_hist_'));

test('switching history off or removing the model table drops its history table', () => {
    assert.deepEqual(drops(model(things(true)), model(things(false))), [DROP], 'history switched off');
    assert.deepEqual(drops(model(things(true)), model()), [DROP], 'the model table removed');
    assert.deepEqual(drops(model(things(false)), model()), [DROP], 'removed after an earlier switch that left the table');
    const removed = migrationPlan(model(things(true)), model(), { dialect: 'pg' });
    assert.ok(removed.indexOf(DROP) > removed.indexOf('DROP TABLE IF EXISTS "customers"'), 'after the table itself');
});

test('no history table is dropped while history is kept, for another layer, outside the scope or by a retaining plan', () => {
    assert.deepEqual(drops(model(things(true)), model(things(true))), [], 'kept');
    assert.deepEqual(drops(model(things(false)), model(things(true))), [], 'switched on: the refresh makes it');
    assert.deepEqual(drops(model(notes), model()), [], 'an app table has no history');
    assert.deepEqual(drops(model(things(true)), model(things(false)), { onlyTableIds: [] }), [], 'outside the scope');
    assert.deepEqual(drops(model(things(true)), model(), { retainRetired: true }), [], 'a retaining plan drops no table');
});
