/**
 * A retired stored computed field that reads another stored computed field
 * comes back with a column built from the CURRENT rule of what it reads.
 *
 * On Postgres the generated column of `b` (reads `a`) carries `a`'s rule
 * written out (computedDialect.expandForPg). While `b` is retired its column
 * only moves aside, so a release that changes `a` leaves that copy behind:
 * `b` is in neither model's fields, the planner never treats it as a reader,
 * and Postgres lets `a` be rebuilt because `b`'s column reads `a`'s base
 * columns. When `b` returns with the same text, its column must be rebuilt
 * anyway, or every row keeps the old rule without any error.
 *
 * Run: cd server && node --test core/dataEngine/dataModel/retainedColumns.unretireChain.test.js
 */

'use strict';

const { test, after } = require('node:test');
const assert = require('node:assert/strict');

const { pgliteDb } = require('../../../testUtils/pgliteDb');
const { migrationPlan, retireMetaFor } = require('./migrationPlan');
const { ddlForTable } = require('./ddl');

const X = { id: 'fld_x', key: 'x', name: 'x', type: 'number' };
const computed = (id, key, expr) => ({ id, key, name: key, type: 'computed', computed: { expr, stored: true, type: 'number' } });
const A1 = computed('fld_a', 'a', 'x * 2');
const A2 = computed('fld_a', 'a', 'x * 3');
const B = computed('fld_b', 'b', 'a + 1');
const PLAIN = computed('fld_p', 'p', 'x + 1');
const table = (fields, over = {}) => ({ id: 'tbl_calc', key: 'calc', name: 'calc', fields, ...over });
const model = (tables) => ({ modelVersion: 1, tables });
const OPTS = { dialect: 'pg', retainRetired: true };

const { pg } = pgliteDb();
after(async () => { await pg.close(); });

async function runPlan(plan) {
    await pg.transaction(async (tx) => { for (const stmt of plan) await tx.exec(stmt); });
}

test('a returning field that reads a stored computed field is rebuilt, one that does not is only moved back', () => {
    const back = migrationPlan(
        model([table([X, A2], { retired_fields: [retireMetaFor(B), retireMetaFor(PLAIN)] })]),
        model([table([X, A2, B, PLAIN])]),
        OPTS,
    );
    assert.ok(back.includes('ALTER TABLE "calc" DROP COLUMN IF EXISTS "b"'), back.join('\n'));
    assert.ok(!back.includes('ALTER TABLE "calc" DROP COLUMN IF EXISTS "p"'), back.join('\n'));
});

test('pglite: retire b, change a, return b: b computes from the new rule of a', async () => {
    await pg.exec(ddlForTable(table([X, A1, B]), { dialect: 'pg' }));
    await pg.query(`INSERT INTO calc (id, x) VALUES ('r1', 10)`);
    assert.equal(Number((await pg.query(`SELECT b FROM calc`)).rows[0].b), 21);

    const retired = table([X, A1], { retired_fields: [retireMetaFor(B)] });
    await runPlan(migrationPlan(model([table([X, A1, B])]), model([retired]), { ...OPTS, retiredFieldIds: new Set(['fld_b']) }));

    const changed = table([X, A2], { retired_fields: [retireMetaFor(B)] });
    await runPlan(migrationPlan(model([retired]), model([changed]), OPTS));
    assert.equal(Number((await pg.query(`SELECT a FROM calc`)).rows[0].a), 30);

    await runPlan(migrationPlan(model([changed]), model([table([X, A2, B])]), OPTS));
    const row = (await pg.query(`SELECT a, b FROM calc`)).rows[0];
    assert.deepEqual({ a: Number(row.a), b: Number(row.b) }, { a: 30, b: 31 });
});
