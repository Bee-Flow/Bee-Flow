/**
 * The SQLite full-text triggers find the FTS row of an app row through the FTS
 * rowid, never through the UNINDEXED id column: FTS5 can only look up MATCH and
 * rowid, so `WHERE id = old."id"` reads the whole FTS table for every updated
 * or deleted row (O(N) per row, hours for a bulk edit of a large table).
 *
 * The plan of every DELETE the triggers run must be a rowid lookup, and the
 * search must still find exactly the rows that hold the words after inserts,
 * updates of the field, updates of another field and deletes.
 *
 * Run: cd server && node --test core/dataEngine/dataModel/fulltext.rowidTriggers.engines.test.js
 */

'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const Database = require('better-sqlite3');

const { ddlForTable } = require('./ddl');
const { fulltextCreateDdl, fulltextWhere } = require('./fulltext.mts');

const TABLE = {
    id: 'tbl_items1',
    key: 'items',
    fields: [
        { id: 'fld_title', key: 'title', type: 'text', fulltext: true },
        { id: 'fld_note', key: 'note', type: 'text' },
    ],
};
const DDL = fulltextCreateDdl({ tableId: TABLE.id, tableKey: TABLE.key, fieldId: 'fld_title', fieldKey: 'title', dialect: 'sqlite' });

function setUp() {
    const db = new Database(':memory:');
    db.exec(ddlForTable(TABLE, { dialect: 'sqlite' }));
    db.prepare(`INSERT INTO items (id, title, note) VALUES ('a0', 'present before the index', 'x')`).run();
    for (const s of DDL) db.exec(s);
    return db;
}

/** The DELETE statements inside the trigger bodies, with the old row's values as parameters. */
function triggerDeletes() {
    const out = [];
    for (const s of DDL.filter((x) => x.startsWith('CREATE TRIGGER'))) {
        const body = s.slice(s.indexOf(' BEGIN ') + 7, s.lastIndexOf(' END'));
        for (const stmt of body.split(';').map((x) => x.trim()).filter((x) => x.startsWith('DELETE'))) {
            out.push(stmt.split('old.rowid').join('?').split('old."id"').join('?'));
        }
    }
    return out;
}

test('every DELETE a trigger runs looks the FTS row up by rowid, not by a scan', () => {
    const db = setUp();
    const deletes = triggerDeletes();
    assert.equal(deletes.length, 2, DDL.join('\n'));
    for (const stmt of deletes) {
        const params = stmt.split('?').length - 1;
        const plan = db.prepare(`EXPLAIN QUERY PLAN ${stmt}`).all(...Array(params).fill(1));
        const detail = plan.map((r) => r.detail).join(' | ');
        // FTS5 reports a rowid lookup as `INDEX 0:=`, a full scan as a bare `INDEX 0:`.
        assert.ok(detail.endsWith('VIRTUAL TABLE INDEX 0:='), `${stmt} scans the whole FTS table: ${detail}`);
    }
    db.close();
});

test('search keeps finding exactly the rows that hold the words through inserts, updates and deletes', () => {
    const db = setUp();
    const find = (value) => {
        const w = fulltextWhere({ tableId: TABLE.id, fieldId: 'fld_title', column: '"title"', value, dialect: 'sqlite' });
        return db.prepare(`SELECT id FROM items WHERE ${w.sql} ORDER BY id`).all(...w.params).map((r) => r.id);
    };
    const ins = db.prepare('INSERT INTO items (id, title, note) VALUES (?, ?, ?)');
    ins.run('a1', 'red bike', 'n');
    ins.run('a2', 'blue bike', 'n');
    ins.run('a3', null, 'n');
    assert.deepEqual(find('bike'), ['a1', 'a2']);
    assert.deepEqual(find('present'), ['a0']);

    db.prepare(`UPDATE items SET title = 'green drawer' WHERE id = 'a1'`).run();
    db.prepare(`UPDATE items SET note = 'changed' WHERE id = 'a2'`).run();
    db.prepare(`UPDATE items SET title = 'yellow bike' WHERE id = 'a3'`).run();
    assert.deepEqual(find('bike'), ['a2', 'a3']);
    assert.deepEqual(find('drawer'), ['a1']);
    assert.deepEqual(find('red'), []);

    db.prepare(`DELETE FROM items WHERE id IN ('a2', 'a0')`).run();
    assert.deepEqual(find('bike'), ['a3']);
    assert.deepEqual(find('present'), []);
    const ftsRows = db.prepare(`SELECT count(*) AS n FROM "${DDL[0].split('"')[1]}"`).get().n;
    assert.equal(ftsRows, 2, 'one FTS row per app row with a title');

    // A replayed build clears and refills, still one FTS row per app row.
    for (const s of DDL) db.exec(s);
    assert.deepEqual(find('bike'), ['a3']);
    db.close();
});

test('a bulk update of the field on a few thousand rows stays fast', () => {
    const db = setUp();
    const ins = db.prepare('INSERT INTO items (id, title, note) VALUES (?, ?, ?)');
    db.transaction(() => { for (let i = 0; i < 20000; i++) ins.run(`r${i}`, `item number ${i}`, 'n'); })();
    const started = Date.now();
    db.prepare(`UPDATE items SET title = title || ' updated' WHERE id IN (SELECT id FROM items LIMIT 2000)`).run();
    db.prepare(`DELETE FROM items WHERE id IN (SELECT id FROM items LIMIT 2000)`).run();
    const ms = Date.now() - started;
    // Keyed by id this is ~4000 full scans of 20k FTS rows (seconds); by rowid, milliseconds.
    assert.ok(ms < 1500, `took ${ms} ms`);
    db.close();
});
