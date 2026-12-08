/**
 * The engine a server runs App Studio on (utils/engineFlag.js): Postgres unless it is told to
 * stay on SQLite. The answer is read from the environment on every call, so each case sets it.
 *
 * Run: cd server && node --test utils/engineFlag.test.js
 */

'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const engineFlag = require('./engineFlag');

const before = process.env.STUDIO_APP_ENGINE;
test.after(() => {
    engineFlag._setForTests(null);
    if (before === undefined) delete process.env.STUDIO_APP_ENGINE;
    else process.env.STUDIO_APP_ENGINE = before;
});

/** @param {string | undefined} value */
function withEnv(value) {
    engineFlag._setForTests(null);
    if (value === undefined) delete process.env.STUDIO_APP_ENGINE;
    else process.env.STUDIO_APP_ENGINE = value;
    return engineFlag.getDialect();
}

test('a server that says nothing runs App Studio on Postgres', () => {
    assert.equal(withEnv(undefined), 'pg');
    assert.equal(engineFlag.isPg(), true);
    assert.equal(engineFlag.resolveDialect(undefined), 'pg');
    assert.equal(withEnv(''), 'pg', 'an empty value (a compose file without the variable) is nothing said');
});

test('STUDIO_APP_ENGINE=sqlite keeps the server on SQLite', () => {
    assert.equal(withEnv('sqlite'), 'sqlite');
    assert.equal(engineFlag.isPg(), false);
    assert.equal(withEnv(' SQLite '), 'sqlite', 'however it was typed');
});

test('STUDIO_APP_ENGINE=pg is the default said aloud', () => {
    assert.equal(withEnv('pg'), 'pg');
});

test('a value that names neither engine is the default, and the server can say so at start', () => {
    assert.equal(withEnv('postgres'), 'pg');
    assert.equal(engineFlag.unknownEngineValue(), 'postgres');
    withEnv('sqlite');
    assert.equal(engineFlag.unknownEngineValue(), null);
    withEnv('pg');
    assert.equal(engineFlag.unknownEngineValue(), null);
    withEnv(undefined);
    assert.equal(engineFlag.unknownEngineValue(), null);
});

test('a caller that names its own storage is not overruled, and a test can pin either engine', () => {
    withEnv(undefined);
    assert.equal(engineFlag.resolveDialect({ dialect: 'sqlite' }), 'sqlite');
    engineFlag._setForTests('sqlite');
    assert.equal(engineFlag.getDialect(), 'sqlite');
    engineFlag._setForTests(null);
    assert.equal(engineFlag.getDialect(), 'pg');
});
