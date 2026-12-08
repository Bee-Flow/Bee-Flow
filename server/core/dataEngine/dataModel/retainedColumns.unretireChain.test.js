/**
 * A retired stored computed field that reads another stored computed field
 * comes back computing from the CURRENT rule of what it reads.
 *
 * While `b` (reads `a`) is retired its column only moves aside and nothing
 * assigns it: `b` is in neither model's fields. A release that changes `a` in
 * the meantime leaves the values of `b` behind. When `b` returns with the same
 * text, its column moves back, the table's trigger function is made again with
 * `b` in it, and every row is recomputed.
 *
 * Run: cd server && node --require ./testUtils/registerFeatures.js --test core/dataEngine/dataModel/retainedColumns.unretireChain.test.js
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

test('returning stored computed fields get their columns back, are checked, and every row is recomputed', () => {
    const back = migrationPlan(
        model([table([X, A2], { retired_fields: [retireMetaFor(B), retireMetaFor(PLAIN)] })]),
        model([table([X, A2, B, PLAIN])]),
        OPTS,
    );
    assert.ok(!back.some((s) => /DROP COLUMN/.test(s)), back.join('\n'));
    assert.equal(back[0], 'DROP TRIGGER IF EXISTS "_sc_tbl_calc" ON "calc"');
    assert.ok(back.some((s) => s.includes("'_r_fld_b'") && s.includes('RENAME COLUMN')), 'the column of b moves back');
    assert.ok(back.some((s) => s.includes("'_r_fld_p'") && s.includes('RENAME COLUMN')), 'and so does the column of p');
    assert.ok(back.includes('SELECT CAST(("a" + 1) AS NUMERIC) FROM "calc" LIMIT 0'));
    const fn = back.find((s) => s.startsWith('CREATE OR REPLACE FUNCTION "_sc_tbl_calc"()'));
    assert.ok(fn.indexOf('NEW."a" :=') < fn.indexOf('NEW."b" :='), 'b is assigned after what it reads');
    assert.equal(back.at(-1), 'UPDATE "calc" SET "id" = "id"');
});

test('retiring a stored computed field takes it out of the trigger function; nothing is recomputed', () => {
    const retired = table([X, A1], { retired_fields: [retireMetaFor(B)] });
    const plan = migrationPlan(model([table([X, A1, B])]), model([retired]), { ...OPTS, retiredFieldIds: new Set(['fld_b']) });
    const fn = plan.find((s) => s.startsWith('CREATE OR REPLACE FUNCTION "_sc_tbl_calc"()'));
    assert.ok(fn && !fn.includes('NEW."b"'), plan.join('\n'));
    assert.ok(!plan.some((s) => /^UPDATE /.test(s) || /DROP COLUMN/.test(s)));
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
    // A write while b is retired: the trigger no longer names its column.
    await pg.query(`INSERT INTO calc (id, x) VALUES ('r2', 1)`);

    await runPlan(migrationPlan(model([changed]), model([table([X, A2, B])]), OPTS));
    const rows = (await pg.query(`SELECT a, b FROM calc ORDER BY id`)).rows.map((r) => ({ a: Number(r.a), b: Number(r.b) }));
    assert.deepEqual(rows, [{ a: 30, b: 31 }, { a: 3, b: 4 }], 'the row written while b was away has its value too');
});
