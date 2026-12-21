// @typecheck strict
// Run inside the final server image. Keep the system SQLite review separate
// from the application binding, which accepts SQL from page authors.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import Database from 'better-sqlite3';

const db = new Database(':memory:');
try {
    const source = db.prepare('SELECT sqlite_source_id()').pluck().get();
    assert.ok(typeof source === 'string');
    assert.match(source, / [+]fts5-2f98790d-2e21a28e$/, 'Missing SQLite FTS5 backports');
    db.exec('CREATE VIRTUAL TABLE docs USING fts5(body)');
    db.prepare('INSERT INTO docs VALUES (?)').run('local search');
    assert.equal(db.prepare('SELECT count(*) FROM docs WHERE docs MATCH ?').pluck().get('loc*'), 1);
    assert.doesNotMatch(readFileSync('/proc/self/maps', 'utf8'), /\/libsqlite3\.so/);
} finally {
    db.close();
}
