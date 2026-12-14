/**
 * The words of time and pairs on a model table (modelTimeValidate.mts): history only on a table of
 * things and never on its key, a change date that is a date column before the entity step, a picture
 * only as the last step of a table with its `period` date field, a table in between with exactly two
 * links to two other tables.
 *
 * Run: cd server && node --test appStudio/dataModel/modelTimeValidate.test.js
 */

const test = require('node:test');
const assert = require('node:assert/strict');

const { modelTimeErrors } = require('./modelTimeValidate.mts');

const ACCESS = { default: 'owner', roles: {}, rowFilters: {} };
const RAW = { id: 'tbl_raw001', key: 'people_raw', layer: 'raw', access: ACCESS, fields: [['code', 'text'], ['region', 'text'], ['since', 'date'], ['note', 'text']].map(([key, type]) => ({ key, type })) };
const things = (extra = {}, steps = [{ entity: { key: ['code'], columns: ['region', 'since'], rule: 'newest', order: 'since' } }]) => ({
    id: 'tbl_mod001', key: 'people', layer: 'model', access: ACCESS,
    recipe: { steps: [{ from: RAW.id }, ...steps] },
    fields: [['code', 'text'], ['region', 'text'], ['since', 'date']].map(([key, type]) => ({ key, type })),
    ...extra,
});
const errors = (t, more = []) => modelTimeErrors({ modelVersion: 2, tables: [RAW, t, ...more] }, t, 'tables[1]');

test('history: on a table of things, of its fields that are no key; a change date is a date column before the entity step', () => {
    assert.deepEqual(errors(things({ history: { columns: ['region'] } })), []);
    assert.deepEqual(errors(things({ history: { columns: ['region'], changedOn: 'since' } })), []);
    assert.match(errors(things({ history: { columns: ['code'] } }))[0], /identifies the thing/);
    assert.match(errors(things({ history: { columns: ['nope'] } }))[0], /no field of the table/);
    assert.match(errors(things({ history: { columns: [] } }))[0], /1 to 20 different fields/);
    assert.match(errors(things({ history: { columns: ['region'], changedOn: 'region' } }))[0], /date column/);
    assert.match(errors(things({ history: { columns: ['region'], extra: 1 } }))[0], /must be \{ columns/);
    assert.match(errors(things({ history: { columns: ['region'] } }, []))[0], /only a table of things/);
});

test('a picture is the last step, once, of a table with the date field period', () => {
    const fields = [{ key: 'code', type: 'text' }, { key: 'period', type: 'date' }, { key: 'picture_of', type: 'text' }];
    assert.deepEqual(errors({ ...things({}, [{ picture: { every: 'month' } }]), fields }), []);
    assert.match(errors({ ...things({}, [{ picture: { every: 'month' } }, { filter: { filters: [] } }]), fields })[0], /last step/);
    assert.match(errors({ ...things({}, [{ picture: { every: 'month' } }, { picture: { every: 'day' } }]), fields })[0], /last step/);
    assert.match(errors(things({}, [{ picture: { every: 'month' } }]))[0], /date field "period"/);
});

test('a table in between links to exactly two other tables', () => {
    const link = (key, table) => ({ key, type: 'relation', relation: { table, on: 'code', fk: false } });
    const pair = (fields) => ({ id: 'tbl_pair01', key: 'pairs', layer: 'model', access: ACCESS, recipe: { steps: [{ from: RAW.id }] }, fields, bridge: true });
    assert.deepEqual(errors(pair([link('a', 'tbl_x'), link('b', 'tbl_y')])), []);
    assert.match(errors(pair([link('a', 'tbl_x')]))[0], /exactly two/);
    assert.match(errors(pair([link('a', 'tbl_x'), link('b', 'tbl_x')]))[0], /exactly two/);
    assert.match(errors(pair([link('a', 'tbl_x'), link('b', 'tbl_pair01')]))[0], /exactly two/);
    assert.match(errors({ ...pair([link('a', 'tbl_x'), link('b', 'tbl_y')]), bridge: 'yes' })[0], /true or absent/);
});
