/**
 * The field options `indexed` and `fulltext` and a table's declared indexes,
 * through real migrations on both engines: real SQLite (better-sqlite3, the plan
 * run the way the App Studio store runs it, with its statement guard) and real
 * Postgres (PGlite, through the per-app engine).
 *
 *   - `indexed` on a field and a `table.indexes` entry on that one column are the
 *     same index (one name, built once); the build is reported with the row count.
 *   - Before a column is converted, dropped or rebuilt, the indexes and full-text
 *     objects on it go; the surviving ones come back afterwards.
 *   - `fulltext` builds the word-search objects over the rows already there,
 *     follows a table or field rename, and leaves nothing behind when the option,
 *     the field or the table goes.
 *
 * Run: cd server && node --require ./testUtils/registerFeatures.js --test core/dataEngine/dataModel/migrationIndexes.engines.test.js
 */

'use strict';

const test = require('node:test');
const assert = require('node:assert');

process.env.NODE_ENV = 'test';

const { planMigration } = require('./migrationPlan');
const { tableIndexName } = require('./linkedFields');
const { fulltextWhere, fulltextIndexName, fulltextTableName } = require('./fulltext.mts');
const { validateDataModel } = require('../../../appStudio/dataModel/modelValidate');
const { memorySqlite, applyGuarded } = require('../../../testUtils/sqliteMigration.testkit');
const { usePgAppEngine } = require('../../../testUtils/pgAppEngine.testkit');

const TABLE_ID = 'tbl_bikes01';
const F = {
    sku: { id: 'fld_sku001', key: 'sku', name: 'SKU', type: 'text' },
    description: { id: 'fld_desc01', key: 'description', name: 'Description', type: 'text' },
    brand: { id: 'fld_brand1', key: 'brand', name: 'Brand', type: 'text' },
    price: { id: 'fld_price1', key: 'price', name: 'Price', type: 'text' },
    brand_norm: { id: 'fld_brandn', key: 'brand_norm', name: 'Brand norm', type: 'computed', computed: { expr: 'upper(trim(brand))', stored: true } },
};
const fields = (over = {}, omit = []) => Object.keys(F).filter((k) => !omit.includes(k)).map((k) => ({ ...F[k], ...(over[k] || {}) }));
const model = (tableFields, extra = {}) => ({
    modelVersion: 1,
    tables: [{ id: TABLE_ID, key: 'catalogue', name: 'Catalogue', fields: tableFields, ...extra }],
});
const PLAIN = model(fields());
const ixName = (...ids) => tableIndexName(TABLE_ID, ids);

const ROWS = [
    ['rec_1', 'B1001', 'TORVEL CT2-LTD EBIKE 11SP 500WH + L TL', 'Torvel ', '2412.50'],
    ['rec_2', 'B1002', 'VANTRO L40 FRONT LIGHTSET 1PCS', 'vantro', '38.10'],
    ['rec_3', 'B1003', 'VANTRO K16 CHAINLOCK', 'VANTRO', '24.95'],
    ['rec_4', 'B1004', null, null, null],
];
const COLS = ['id', 'sku', 'description', 'brand', 'price'];

function plan(before, after, dialect) {
    assert.deepStrictEqual(validateDataModel(after).errors, []);
    return planMigration(before, after, { dialect, convertTypes: true });
}

function scenarios(name, dialect, open) {
    const ftsName = (fieldId) => (dialect === 'pg' ? fulltextIndexName(TABLE_ID, fieldId) : fulltextTableName(TABLE_ID, fieldId));
    const find = async (db, table, column, value) => {
        const w = fulltextWhere({ tableId: TABLE_ID, fieldId: F.description.id, column: `"${column}"`, value, dialect });
        return (await db.all(`SELECT id FROM "${table}" WHERE ${w.sql} ORDER BY id`, w.params)).map((r) => r.id);
    };

    test(`${name}: indexed on a field and a table index on that column are one index, reported with the row count`, async () => {
        const db = await open(PLAIN);
        const both = model(fields({ description: { indexed: true } }), {
            indexes: [{ fields: [F.description.id] }, { fields: [F.brand.id, F.price.id] }],
        });
        const planned = plan(PLAIN, both, dialect);
        assert.strictEqual(planned.statements.filter((s) => /^CREATE INDEX/.test(s)).length, 2, planned.statements.join('\n'));
        const ops = planned.ops.filter((o) => o.kind === 'index');
        assert.deepStrictEqual(ops.map((o) => [o.reason, o.index.kind, o.index.name, o.index.fields]), [
            ['declared', 'index', ixName(F.description.id), ['description']],
            ['declared', 'index', ixName(F.brand.id, F.price.id), ['brand', 'price']],
        ]);
        const { probed } = await db.apply(planned);
        assert.deepStrictEqual(probed.map((p) => p.n), [ROWS.length, ROWS.length], 'each build carries the rows it reads');
        const names = await db.objects();
        assert.ok(names.includes(ixName(F.description.id)) && names.includes(ixName(F.brand.id, F.price.id)), names.join(', '));

        // The option alone keeps the index; with neither it is dropped by name.
        const optionOnly = model(fields({ description: { indexed: true } }));
        const kept = plan(both, optionOnly, dialect);
        assert.deepStrictEqual(kept.statements, [`DROP INDEX IF EXISTS "${ixName(F.brand.id, F.price.id)}"`]);
        await db.apply(kept);
        const gone = plan(optionOnly, PLAIN, dialect);
        assert.deepStrictEqual(gone.statements, [`DROP INDEX IF EXISTS "${ixName(F.description.id)}"`]);
        await db.apply(gone);
        assert.ok(!(await db.objects()).some((n) => n.startsWith('ixd_')));
        await db.close();
    });

    test(`${name}: indexes on a converted, a rebuilt and a removed column go first and the surviving ones come back`, async () => {
        const indexed = model(fields({ sku: { indexed: true }, price: { indexed: true }, brand_norm: { indexed: true } }), {
            indexes: [{ fields: [F.brand.id, F.price.id] }],
        });
        const db = await open(indexed);
        const next = model(fields({
            price: { indexed: true, type: 'number' },
            brand_norm: { indexed: true, computed: { expr: 'lower(trim(brand))', stored: true } },
        }, ['sku']), { indexes: [{ fields: [F.brand.id, F.price.id] }] });
        const planned = plan(indexed, next, dialect);
        const firstAlter = planned.statements.findIndex((s) => /^ALTER TABLE/.test(s));
        const earlyDrops = planned.statements.slice(0, firstAlter);
        // SQLite builds the column of a stored computed field anew when its rule changes, so its index goes
        // first. Postgres keeps the column (the rows are recomputed in place) and the index with it.
        const rebuilt = dialect === 'pg' ? [] : [[F.brand_norm.id]];
        for (const ids of [[F.sku.id], [F.price.id], ...rebuilt, [F.brand.id, F.price.id]]) {
            assert.ok(earlyDrops.includes(`DROP INDEX IF EXISTS "${ixName(...ids)}"`), `${ids.join('+')} dropped before the first ALTER`);
        }
        if (dialect === 'pg') assert.ok(!planned.statements.includes(`DROP INDEX IF EXISTS "${ixName(F.brand_norm.id)}"`));
        await db.apply(planned);
        const rows = await db.all('SELECT * FROM catalogue ORDER BY id');
        assert.strictEqual(rows.length, ROWS.length);
        assert.strictEqual(Number(rows[0].price), 2412.5);
        assert.strictEqual(rows[0].brand_norm, 'torvel');
        assert.ok(!('sku' in rows[0]));
        const names = (await db.objects()).filter((n) => n.startsWith('ixd_')).sort();
        assert.deepStrictEqual(names, [ixName(F.price.id), ixName(F.brand_norm.id), ixName(F.brand.id, F.price.id)].sort());
        // The index on the recomputed column answers with the new values.
        assert.deepStrictEqual((await db.all(`SELECT id FROM catalogue WHERE brand_norm = 'vantro' ORDER BY id`)).map((r) => r.id), ['rec_2', 'rec_3']);
        await db.close();
    });

    test(`${name}: fulltext builds over the rows there, follows a rename, and goes with the option`, async () => {
        const db = await open(PLAIN);
        const searchable = model(fields({ description: { fulltext: true } }));
        const planned = plan(PLAIN, searchable, dialect);
        const [op] = planned.ops.filter((o) => o.kind === 'index');
        assert.deepStrictEqual([op.reason, op.index.kind, op.index.name, op.index.fields, op.fieldKey],
            ['fulltext', 'fulltext', ftsName(F.description.id), ['description'], 'description']);
        const { probed } = await db.apply(planned);
        assert.deepStrictEqual(probed.map((p) => p.n), [ROWS.length]);
        assert.deepStrictEqual(await find(db, 'catalogue', 'description', 'vantro l40'), ['rec_2']);
        assert.deepStrictEqual(await find(db, 'catalogue', 'description', 'VANTRO'), ['rec_2', 'rec_3']);

        // A table and a field renamed in one save: the search keeps working, also for a row written afterwards.
        const renamed = {
            modelVersion: 1,
            tables: [{ id: TABLE_ID, key: 'articles', name: 'Articles', fields: fields({ description: { fulltext: true, key: 'summary' } }) }],
        };
        await db.apply(plan(searchable, renamed, dialect));
        await db.exec(`INSERT INTO articles (id, summary) VALUES ('rec_9', 'MERLOK TYRE 29X2.4 FOLDING')`);
        assert.deepStrictEqual(await find(db, 'articles', 'summary', 'vantro'), ['rec_2', 'rec_3']);
        assert.deepStrictEqual(await find(db, 'articles', 'summary', 'merlok tyre'), ['rec_9']);
        await db.exec(`UPDATE articles SET summary = 'MERLOK PUMP' WHERE id = 'rec_9'`);
        assert.deepStrictEqual(await find(db, 'articles', 'summary', 'tyre'), []);

        // The option goes: nothing is left, and the table takes rows as before.
        const off = { modelVersion: 1, tables: [{ ...renamed.tables[0], fields: fields({ description: { key: 'summary' } }) }] };
        await db.apply(plan(renamed, off, dialect));
        assert.deepStrictEqual((await db.objects()).filter((n) => /^(_fts_|ixs_)/.test(n)), []);
        await db.exec(`INSERT INTO articles (id, summary) VALUES ('rec_10', 'after')`);
        await db.close();
    });

    test(`${name}: a removed fulltext field, and a dropped table, leave no search objects behind`, async () => {
        const searchable = model(fields({ description: { fulltext: true, indexed: true }, brand: { fulltext: true } }));
        const db = await open(searchable);
        assert.strictEqual((await db.objects()).filter((n) => n === ftsName(F.description.id) || n === ftsName(F.brand.id)).length, 2);
        await db.apply(plan(searchable, model(fields({ brand: { fulltext: true } }, ['description'])), dialect));
        // The object itself, not SQLite's own shadow tables and triggers behind it.
        const left = (await db.objects()).filter((n) => /^(_fts|ixs|ixd)_[0-9a-f]{16}$/.test(n));
        assert.deepStrictEqual(left, [ftsName(F.brand.id)]);
        assert.strictEqual((await db.all('SELECT id FROM catalogue')).length, ROWS.length);
        await db.apply(plan(model(fields({ brand: { fulltext: true } }, ['description'])), { modelVersion: 1, tables: [] }, dialect));
        assert.deepStrictEqual((await db.objects()).filter((n) => /^(_fts_|ixs_|ixd_)/.test(n)), []);
        await db.close();
    });

    test(`${name}: a stored computed field can be indexed, and a text conversion keeps a fulltext field searchable`, async () => {
        const start = model(fields({ brand_norm: { indexed: true }, description: { fulltext: true } }));
        const db = await open(start);
        assert.ok((await db.objects()).includes(ixName(F.brand_norm.id)));
        // text → richtext is a safe pair that keeps the column a text column.
        const next = model(fields({ brand_norm: { indexed: true }, description: { fulltext: true, type: 'richtext' } }));
        await db.apply(plan(start, next, dialect));
        assert.deepStrictEqual(await find(db, 'catalogue', 'description', 'ebike'), ['rec_1']);
        await db.close();
    });
}

// ── SQLite ─────────────────────────────────────────────────────────

function openSqlite(start) {
    const db = memorySqlite();
    applyGuarded(db, planMigration({ tables: [] }, PLAIN, { dialect: 'sqlite' }));
    const ins = db.prepare(`INSERT INTO catalogue (${COLS.join(', ')}) VALUES (?, ?, ?, ?, ?)`);
    for (const r of ROWS) ins.run(...r);
    if (start !== PLAIN) applyGuarded(db, planMigration(PLAIN, start, { dialect: 'sqlite' }));
    return {
        db,
        apply: (planned) => applyGuarded(db, planned),
        all: (sql, params = []) => db.prepare(sql).all(...params),
        exec: (sql) => db.exec(sql),
        objects: () => db.prepare(`SELECT name FROM sqlite_master WHERE name NOT LIKE 'sqlite_%'`).all().map((r) => r.name),
        close: () => db.close(),
    };
}

scenarios('SQLite', 'sqlite', openSqlite);

test('SQLite: a plan with index and full-text builds replayed after it already ran changes nothing (the reconcile path)', () => {
    const lite = openSqlite(PLAIN);
    const next = model(fields({ description: { fulltext: true, indexed: true } }), { indexes: [{ fields: [F.brand.id] }] });
    const planned = planMigration(PLAIN, next, { dialect: 'sqlite' });
    lite.apply(planned);
    const fts = fulltextTableName(TABLE_ID, F.description.id);
    const count = () => lite.all(`SELECT count(*) AS n FROM "${fts}"`)[0].n;
    const before = [lite.objects().sort(), count()];
    lite.apply(planned);
    assert.deepStrictEqual([lite.objects().sort(), count()], before);
    assert.strictEqual(count(), 3, 'one entry per row that has a value');
    lite.close();
});

// ── Postgres ───────────────────────────────────────────────────────

const pgApp = usePgAppEngine(test);
const OWNER = 'owner-index';
let appSeq = 0;

async function openPg(start) {
    const appId = `ix${++appSeq}`;
    await pgApp.rawQuery(`INSERT INTO studio_apps (id, user_id, engine) VALUES ($1, $2, 'pg')`, [appId, OWNER]);
    const apply = (planned) => pgApp.engine.applyMigration(OWNER, appId, planned.statements, { probes: planned.probes });
    await apply(planMigration({ tables: [] }, PLAIN, { dialect: 'pg' }));
    for (const r of ROWS) {
        await pgApp.engine.exec(OWNER, appId, `INSERT INTO catalogue (${COLS.join(', ')}) VALUES (?, ?, ?, ?, ?)`, r);
    }
    if (start !== PLAIN) await apply(planMigration(PLAIN, start, { dialect: 'pg' }));
    return {
        apply,
        all: async (sql, params = []) => (await pgApp.engine.query(OWNER, appId, sql, params)).rows,
        exec: (sql) => pgApp.engine.exec(OWNER, appId, sql, []),
        objects: async () => (await pgApp.rawQuery(`SELECT indexname AS name FROM pg_indexes WHERE schemaname = $1`, [`app_${appId}`])).rows.map((r) => r.name),
        close: async () => {},
    };
}

scenarios('Postgres', 'pg', openPg);

test('Postgres: a table rename leaves the word-search index alone (it follows the table)', () => {
    const searchable = model(fields({ description: { fulltext: true } }));
    const renamed = { modelVersion: 1, tables: [{ ...searchable.tables[0], key: 'articles' }] };
    assert.deepStrictEqual(planMigration(searchable, renamed, { dialect: 'pg' }).statements, ['ALTER TABLE "catalogue" RENAME TO "articles"']);
    const lite = planMigration(searchable, renamed, { dialect: 'sqlite' }).statements;
    assert.ok(lite.some((s) => /^DROP TRIGGER/.test(s)) && lite.some((s) => /^CREATE TRIGGER .* ON "articles"/.test(s)), 'SQLite triggers name the table');
});

test('a model without these options plans exactly what it planned before: no statement, no op', () => {
    for (const dialect of ['sqlite', 'pg']) {
        const planned = planMigration(PLAIN, PLAIN, { dialect });
        assert.deepStrictEqual([planned.statements, planned.ops, planned.probes], [[], [], []]);
    }
});
