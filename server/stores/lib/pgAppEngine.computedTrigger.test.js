/**
 * Where a stored computed field failed inside its table's row trigger: the engine reads the
 * function and the line from the context Postgres gives with the error
 * (pgAppEngineHelpers.js computedTriggerSite) and carries the two on the error it throws, for
 * whoever maps a failed migration to a field. Nothing else of the context is passed on.
 *
 * Run: cd server && node --require ./testUtils/registerFeatures.js --test stores/lib/pgAppEngine.computedTrigger.test.js
 */

'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

process.env.NODE_ENV = 'test';

const { computedTriggerSite } = require('./pgAppEngineHelpers');
const { usePgAppEngine } = require('../../testUtils/pgAppEngine.testkit');
const { planMigration } = require('../../core/dataEngine/dataModel/migrationPlan');

test('the function and the line are read from the first line of the context, and only for a stored-computed trigger', () => {
    const at = (where) => computedTriggerSite({ where });
    assert.deepEqual(at('PL/pgSQL function app_shop1._sc_tbl_bikes01() line 3 at assignment'), { fn: '_sc_tbl_bikes01', line: 3 });
    assert.deepEqual(at('PL/pgSQL function "app_a-b-c"._sc_tbl_bikes01() line 12 at assignment\nSQL statement "UPDATE catalogue SET id = id"'), { fn: '_sc_tbl_bikes01', line: 12 });
    assert.deepEqual(at('PL/pgSQL function _sc_tbl_bikes01() line 2 at assignment'), { fn: '_sc_tbl_bikes01', line: 2 });
    assert.deepEqual(at('PL/pgSQL assignment "NEW."share" := 100 / NEW."qty""\nPL/pgSQL function app_shop1._sc_tbl_bikes01() line 4 at assignment'), { fn: '_sc_tbl_bikes01', line: 4 });
    for (const where of [
        'PL/pgSQL function app_shop1.other_function() line 3 at assignment',
        'PL/pgSQL function app_shop1._sc_tbl_bikes01() line 3 at RETURN',
        'PL/pgSQL function app_shop1._sc_tbl_bikes01() line x at assignment',
        'PL/pgSQL function app_shop1._sc_tbl_bikes01() line 0 at assignment',
        'SQL function "f" statement 1',
        'SQL statement "UPDATE t SET id = id"\nPL/pgSQL function app_shop1._sc_tbl_bikes01() line 3 at assignment',
        'PL/pgSQL function app_shop1._sc_Tbl() line 3 at assignment',
        '',
    ]) assert.equal(at(where), null, where);
    assert.equal(computedTriggerSite(null), null);
    assert.equal(computedTriggerSite({}), null);
    assert.equal(computedTriggerSite({ where: 42 }), null);
});

const pgApp = usePgAppEngine(test);
const OWNER = 'owner-site';
const field = (key, type = 'text', extra = {}) => ({ id: `fld_${key}0`, key, name: key, type, ...extra });
const stored = (key, expr) => ({ id: `fld_${key}0`, key, name: key, type: 'computed', computed: { expr, stored: true, type: 'number' } });
const MODEL = {
    modelVersion: 1,
    tables: [{ id: 'tbl_bikes01', key: 'catalogue', name: 'Catalogue', fields: [field('brand'), field('qty', 'number'), stored('half', 'qty / 2'), stored('share', '100 / qty')] }],
};

test('a write the trigger refuses: the error of the engine names the function and the line, not the row', async () => {
    await pgApp.rawQuery(`INSERT INTO studio_apps (id, user_id, engine) VALUES ('site1', $1, 'pg')`, [OWNER]);
    const planned = planMigration({ tables: [] }, MODEL, { dialect: 'pg' });
    await pgApp.engine.applyMigration(OWNER, 'site1', planned.statements);
    await pgApp.engine.exec(OWNER, 'site1', `INSERT INTO catalogue (id, brand, qty) VALUES ('r1', 'torvel', 4)`, []);

    const err = await pgApp.engine.exec(OWNER, 'site1', `INSERT INTO catalogue (id, brand, qty) VALUES ('r2', 'private brand', 0)`, []).then(() => null, (e) => e);
    assert.ok(err, 'the insert is refused');
    const [trigger] = planned.triggers;
    assert.deepEqual(err.computedTrigger, { fn: trigger.name, line: trigger.lines.find((l) => l.fieldKey === 'share').line });
    assert.ok(!String(err.message).includes('private brand'));
    // The row before it is as it was, and a row the expression holds for goes in.
    await pgApp.engine.exec(OWNER, 'site1', `INSERT INTO catalogue (id, brand, qty) VALUES ('r3', 'vantro', 50)`, []);
    const rows = (await pgApp.engine.query(OWNER, 'site1', 'SELECT id, half, share FROM catalogue ORDER BY id')).rows;
    assert.deepEqual(rows.map((r) => [r.id, Number(r.half), Number(r.share)]), [['r1', 2, 25], ['r3', 25, 2]]);
});
