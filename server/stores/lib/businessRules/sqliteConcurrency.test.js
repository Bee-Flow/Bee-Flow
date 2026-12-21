'use strict';
/** Independent processes opening one SQLite file. The SQLite blob deployment
 * itself remains a single-replica engine. Multi-replica sites use PostgreSQL. */
const assert = require('node:assert/strict');
const { fork } = require('node:child_process');
const { once } = require('node:events');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const Database = require('better-sqlite3');
const { STATEMENT_OPS } = require('../sqliteBlobStatements');
const { installSqlite, beforeSqlitePlan } = require('../appRuleTransactions.mts');

function runWorker(file, id) {
    const db = new Database(file, { timeout: 8000 });
    process.send('ready');
    try {
        STATEMENT_OPS.exec(db, 'INSERT INTO tasks(id, region, amount) VALUES(?, ?, ?)', [id, 'same', 6], {});
        process.send('saved');
    } catch (e) {
        process.send(e.code ?? e.message);
    } finally { db.close(); process.disconnect(); }
}

function writer(t, file, id) {
    const proc = fork(__filename, ['write', file, id], { execArgv: [] });
    t.after(() => { if (proc.exitCode === null) proc.kill(); });
    const ready = once(proc, 'message');
    const outcome = ready.then(() => once(proc, 'message')).then(([result]) => result);
    const done = once(proc, 'exit').then(([code]) => assert.equal(code, 0));
    return { ready, outcome, done };
}

function suite() {
    const test = require('node:test');
    const { policy, total, approval } = require('./rules.testkit');

    test('two SQLite writers serialize a first write into an empty group', { timeout: 15000 }, async t => {
        const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'studio-concurrency-'));
        const file = path.join(dir, 'records.db');
        const db = new Database(file);
        t.after(() => { db.close(); fs.rmSync(dir, { recursive: true, force: true }); });
        db.exec('CREATE TABLE tasks(id TEXT PRIMARY KEY, updated_at TEXT, amount INTEGER, region TEXT)');
        installSqlite(db, policy([total]));
        db.exec('BEGIN IMMEDIATE');
        const workers = ['first', 'second'].map(id => writer(t, file, id));
        await Promise.all(workers.map(w => w.ready));
        db.exec('COMMIT');
        const results = await Promise.all(workers.map(w => w.outcome));
        await Promise.all(workers.map(w => w.done));
        assert.deepEqual(results.sort(), ['business_rule', 'saved']);
        const rows = db.prepare('SELECT amount FROM tasks').all();
        assert.deepEqual(rows, [{ amount: 6 }]);
    });

    test('approval stamps advance even at the same clock tick and a schema backfill invalidates a decision', t => {
        const db = new Database(':memory:');
        t.after(() => db.close());
        db.exec('CREATE TABLE tasks(id TEXT PRIMARY KEY, updated_at TEXT, title TEXT, amount INTEGER)');
        const rule = { ...approval, field: 'amount' };
        delete rule.lines;
        const set = policy([rule]);
        installSqlite(db, set);
        const initial = '2035-09-11T00:00:00.000Z';
        STATEMENT_OPS.exec(db, 'INSERT INTO tasks(id, title, amount, updated_at) VALUES(?, ?, ?, ?)', ['x', 'pending', 12, initial], {});
        const actor = { role: 'manager', reviews: [{ id: 'x', tableId: rule.tableId, version: initial }] };
        STATEMENT_OPS.exec(db, 'UPDATE tasks SET title=? WHERE id=?', ['approved', 'x'], actor);
        const read = () => db.prepare('SELECT title, amount, updated_at FROM tasks').get();
        const approved = read();
        assert.ok(approved.updated_at > initial);
        assert.equal(approved.title, 'approved');
        db.transaction(() => {
            const before = beforeSqlitePlan(db, set);
            db.exec('UPDATE tasks SET amount=13');
            installSqlite(db, set, before);
        }).immediate();
        const changed = read();
        assert.equal(changed.title, 'pending');
        assert.ok(changed.updated_at > approved.updated_at);
        assert.throws(() => STATEMENT_OPS.exec(db, 'UPDATE tasks SET title=? WHERE id=?', ['approved', 'x'], actor),
            { code: 'business_rule' });
    });
}

if (process.argv[2] === 'write') runWorker(process.argv[3], process.argv[4]);
else suite();
