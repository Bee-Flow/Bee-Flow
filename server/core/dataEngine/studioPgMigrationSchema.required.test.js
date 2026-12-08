// @typecheck
/**
 * A moved app's columns do not carry NOT NULL from a field's `required`.
 *
 * In SQLite a required field can hold NULL: a required field added to a table
 * with rows, or `required` ticked on an existing field, changes no column, and
 * a value that does not fit its type is stored as NULL on the way over. A NOT
 * NULL on the Postgres column refused those rows and failed the move at every
 * start. Requiredness is enforced by the app, as on the add-column path.
 *
 * Run: cd server && node --test core/dataEngine/studioPgMigrationSchema.required.test.js
 */

'use strict';

const test = require('node:test');
const assert = require('node:assert');
const { newPglite } = require('../../testUtils/pgliteTemplate');
const { pgliteQuery } = require('../../testUtils/pglitePool');
const { createSchemaObjects } = require('./studioPgMigrationSchema.mts');

const MODEL = {
    modelVersion: 1,
    tables: [{
        id: 'tbl_people1', key: 'people',
        fields: [
            { id: 'fld_email01', key: 'email', type: 'text', required: true },
            { id: 'fld_score01', key: 'score', type: 'number', required: true, default: 7 },
        ],
    }],
};

let pg = null;
const client = { query: (sql, params) => pgliteQuery(pg)(sql, params) };

test.before(async () => {
    pg = newPglite();
    await pg.exec('CREATE SCHEMA moved; SET search_path = moved, pg_temp');
    // The move runs inside the app's transaction (its savepoints need one).
    await client.query('BEGIN');
    await createSchemaObjects(client, MODEL);
    await client.query('COMMIT');
});

test.after(async () => { if (pg) await pg.close(); });

test('a required field without a default takes the NULL an old row holds', async () => {
    await client.query(`INSERT INTO "people" (id, email, score) VALUES ('p1', NULL, 3)`);
    const { rows } = await client.query(`SELECT email FROM "people" WHERE id = 'p1'`);
    assert.strictEqual(rows[0].email, null);
});

test('a required field with a default takes NULL too, and still fills its default on a new row', async () => {
    await client.query(`INSERT INTO "people" (id, email, score) VALUES ('p2', 'a@example.test', NULL)`);
    await client.query(`INSERT INTO "people" (id, email) VALUES ('p3', 'b@example.test')`);
    const { rows } = await client.query(`SELECT id, score FROM "people" WHERE id IN ('p2', 'p3') ORDER BY id`);
    assert.strictEqual(rows[0].score, null);
    assert.strictEqual(Number(rows[1].score), 7);
});
