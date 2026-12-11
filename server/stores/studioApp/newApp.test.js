'use strict';
/**
 * The parts of a new app row that do not come from the person: the engine and data database it is
 * born on, and the template columns.
 *
 * Run: cd server && node --test stores/studioApp/newApp.test.js
 */

const { test } = require('node:test');
const assert = require('node:assert/strict');

const { newAppStorage, templateProvenance } = require('./newApp.mts');

test('a new app is born on the engine the server runs; only on Postgres is the data database asked', () => {
    let asked = 0;
    const location = () => { asked += 1; return 'apps'; };
    assert.deepEqual(newAppStorage('pg', location), { engine: 'pg', dataDatabase: 'apps' });
    assert.equal(asked, 1);
    assert.deepEqual(newAppStorage('sqlite', location), { engine: 'sqlite', dataDatabase: 'core' });
    assert.deepEqual(newAppStorage('', location), { engine: 'sqlite', dataDatabase: 'core' });
    assert.equal(asked, 1, 'not asked off Postgres');
});

test('a blank app stores no template; a version that is not a whole number is not stored', () => {
    assert.deepEqual(templateProvenance(), [null, null, null]);
    assert.deepEqual(templateProvenance('', '3', ''), [null, null, null]);
    assert.deepEqual(templateProvenance('tpl_1', 2.5, 'h'), ['tpl_1', null, 'h']);
    assert.deepEqual(templateProvenance('tpl_1', 3, 'sha256:x'), ['tpl_1', 3, 'sha256:x']);
});
