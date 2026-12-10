/**
 * A bike-shop catalogue table with chains of stored computed fields, changed while it
 * holds rows, on both engines: real SQLite (better-sqlite3, the plan run the way
 * the App Studio store runs it, with its statement guard) and real Postgres
 * (PGlite, through the per-app engine).
 *
 * Seven base fields and fifteen stored computed fields in chains (cat_1..cat_4
 * read the description, category reads those four, label reads category and
 * brand_norm, search reads label, speeds reads speeds_a, …). Six of the computed
 * fields are in the table from its CREATE; nine are added later, so on SQLite
 * they are VIRTUAL columns that read other generated columns. On Postgres all
 * fifteen are plain columns that the table's row trigger assigns.
 *
 *   (a) saving the model with only the seven base fields keeps every row;
 *   (b) changing the expression of a field others read gives every reader its new value;
 *   (c) removing a middle field together with its readers leaves the rest working.
 *
 * And the refusals around it: removing only the middle field is refused by the
 * validator with the readers named, and no plan ever says CASCADE.
 *
 * Run: cd server && node --require ./testUtils/registerFeatures.js --test core/dataEngine/dataModel/computedChain.engines.test.js
 */

'use strict';

const test = require('node:test');
const assert = require('node:assert');

process.env.NODE_ENV = 'test';

const { usePgAppEngine } = require('../../../testUtils/pgAppEngine.testkit');
const { memorySqlite, applyGuarded } = require('../../../testUtils/sqliteMigration.testkit');
const { planMigration } = require('./migrationPlan');
const { validateDataModel } = require('../../../appStudio/dataModel/modelValidate');

const text = (key) => ({ id: `fld_${key.replace(/_/g, '')}0`, key, name: key, type: 'text' });
const stored = (key, expr, type) => ({
    id: `fld_${key.replace(/_/g, '')}0`, key, name: key, type: 'computed', computed: { expr, stored: true, ...(type ? { type } : {}) },
});

const BASE = [
    text('sku'), text('description'), text('brand'),
    { id: 'fld_price0', key: 'price', name: 'price', type: 'number' },
    text('colour'), text('model_year'), text('barcode'),
];
/** In the table from its CREATE. */
const FIRST = [
    stored('cat_1', "CASE WHEN description LIKE '%EBIKE%' THEN 'ebike' END"),
    stored('cat_2', "CASE WHEN instr(description, 'LIGHT') > 0 THEN 'light' END"),
    stored('cat_3', "CASE WHEN description LIKE '%CHAINLOCK%' THEN 'lock' END"),
    stored('cat_4', "CASE WHEN instr(description, 'TYRE') > 0 THEN 'tyre' END"),
    stored('category', 'coalesce(cat_1, cat_2, cat_3, cat_4)'),
    stored('brand_norm', 'upper(trim(brand))'),
];
/** Added later, deliberately not in dependency order. */
const LATER = [
    stored('search', "lower(description) || ' ' || lower(label)"),
    stored('label', "brand_norm || ' ' || coalesce(category, '')"),
    stored('speeds', 'CAST(speeds_a AS INTEGER)', 'integer'),
    stored('speeds_a', "CASE WHEN instr(description, 'SP ') > 0 THEN substr(description, instr(description, 'SP ') - 2, 2) END"),
    stored('pieces', 'CAST(pieces_a AS INTEGER)', 'integer'),
    stored('pieces_a', "CASE WHEN instr(description, 'PCS') > 0 THEN substr(description, instr(description, 'PCS') - 1, 1) END"),
    stored('price_band', "CASE WHEN price_incl > 100 THEN 'high' ELSE 'low' END"),
    stored('price_incl', 'price * 1.21', 'number'),
    stored('has_cat', 'CASE WHEN category IS NULL THEN 0 ELSE 1 END', 'integer'),
];
const model = (fields) => ({ modelVersion: 1, tables: [{ id: 'tbl_bikes01', key: 'catalogue', name: 'Catalogue', fields }] });
const CREATED = model([...BASE, ...FIRST]);
const FULL = model([...BASE, ...FIRST, ...LATER]);
const without = (m, keys) => model(m.tables[0].fields.filter((f) => !keys.includes(f.key)));
const withExpr = (m, key, expr) => model(m.tables[0].fields.map((f) => (f.key === key ? { ...f, computed: { ...f.computed, expr } } : f)));

const DESCRIPTIONS = [
    'TORVEL CT2-LTD EBIKE 11SP 500WH + L TL',
    'VANTRO L40 FRONT LIGHTSET 1PCS',
    'VANTRO K16 CHAINLOCK',
    'MERLOK TYRE 29X2.4 FOLDING',
    'SPOKE NIPPLE 2MM',
];
const ROWS = Array.from({ length: 300 }, (_, i) => ({
    id: `rec_${String(i).padStart(4, '0')}`,
    sku: `B${1000 + i}`,
    description: DESCRIPTIONS[i % DESCRIPTIONS.length],
    brand: ['Torvel ', 'vantro', 'VANTRO', ' merlok', null][i % 5],
    price: 10 + i,
    colour: ['black', 'red', 'green'][i % 3],
    model_year: String(2020 + (i % 7)),
    barcode: `87${100000 + i}`,
}));
const COLS = ['id', 'sku', 'description', 'brand', 'price', 'colour', 'model_year', 'barcode'];

/** What every scenario checks: the rows are all there and the base values did not move. */
function assertRowsKept(rows) {
    assert.strictEqual(rows.length, ROWS.length);
    assert.deepStrictEqual(
        rows.slice(0, 3).map((r) => [r.id, r.sku, r.description, Number(r.price)]),
        ROWS.slice(0, 3).map((r) => [r.id, r.sku, r.description, r.price]),
    );
}

/** The model is valid, and its plan never leans on CASCADE. */
function plan(before, after, dialect) {
    assert.deepStrictEqual(validateDataModel(after).errors, []);
    const planned = planMigration(before, after, { dialect, convertTypes: true });
    assert.ok(!planned.statements.some((s) => /\bCASCADE\b/i.test(s)), 'no CASCADE');
    return planned;
}

/** The scenarios, over an engine that can run a plan and read the table. */
function scenarios(name, dialect, open) {
    test(`${name}: nine stored computed fields added to a filled table, in dependency order`, async () => {
        const db = await open();
        const planned = plan(CREATED, FULL, dialect);
        await db.apply(planned);
        const rows = await db.all('SELECT * FROM catalogue ORDER BY id');
        assertRowsKept(rows);
        assert.strictEqual(rows[0].category, 'ebike');
        assert.strictEqual(rows[0].label, 'TORVEL ebike');
        assert.strictEqual(Number(rows[0].speeds), 11);
        assert.strictEqual(Number(rows[1].pieces), 1);
        assert.strictEqual(rows[1].search, 'vantro l40 front lightset 1pcs vantro light');
        assert.strictEqual(rows[299].price_band, 'high');
        assert.strictEqual(Number(rows[4].has_cat), 0);
        const added = planned.ops.filter((o) => o.kind === 'recompute').map((o) => o.fieldKey);
        assert.strictEqual(added.length, LATER.length);
        for (const [reader, read] of [['search', 'label'], ['speeds', 'speeds_a'], ['pieces', 'pieces_a'], ['price_band', 'price_incl']]) {
            assert.ok(added.indexOf(read) < added.indexOf(reader), `${read} before ${reader}`);
        }
        await db.close();
    });

    test(`${name} (a): saving the model with only the seven base fields keeps every row`, async () => {
        const db = await open(FULL);
        const planned = plan(FULL, model(BASE), dialect);
        await db.apply(planned);
        const rows = await db.all('SELECT * FROM catalogue ORDER BY id');
        assertRowsKept(rows);
        assert.deepStrictEqual(Object.keys(rows[0]).filter((k) => !['created_at', 'updated_at', 'created_by', 'org_id'].includes(k)).sort(), [...COLS].sort());
        const dropped = planned.ops.filter((o) => o.kind === 'drop').map((o) => o.fieldKey);
        assert.strictEqual(dropped.length, FIRST.length + LATER.length, 'every drop is an op that names its field');
        for (const [reader, read] of [['search', 'label'], ['label', 'category'], ['category', 'cat_1'], ['speeds', 'speeds_a']]) {
            assert.ok(dropped.indexOf(reader) < dropped.indexOf(read), `${reader} dropped before ${read}`);
        }
        await db.close();
    });

    test(`${name} (b): changing the expression of a field others read recomputes every reader`, async () => {
        const db = await open(FULL);
        const next = withExpr(FULL, 'cat_1', "CASE WHEN description LIKE '%EBIKE%' THEN 'pedelec' END");
        const planned = plan(FULL, next, dialect);
        await db.apply(planned);
        const rows = await db.all('SELECT * FROM catalogue ORDER BY id');
        assertRowsKept(rows);
        assert.strictEqual(rows[0].cat_1, 'pedelec');
        assert.strictEqual(rows[0].category, 'pedelec');
        assert.strictEqual(rows[0].label, 'TORVEL pedelec');
        assert.strictEqual(rows[0].search, 'torvel ct2-ltd ebike 11sp 500wh + l tl torvel pedelec');
        assert.strictEqual(Number(rows[0].has_cat), 1);
        assert.strictEqual(Number(rows[0].speeds), 11, 'a field that does not read it is left alone');
        const rebuilt = planned.ops.filter((o) => o.kind === 'recompute');
        assert.deepStrictEqual(rebuilt.map((o) => o.fieldKey).sort(), ['cat_1', 'category', 'has_cat', 'label', 'search']);
        assert.deepStrictEqual(rebuilt.find((o) => o.fieldKey === 'cat_1').reason, 'expression');
        assert.deepStrictEqual(rebuilt.find((o) => o.fieldKey === 'search').reason, 'dependency');
        await db.close();
    });

    test(`${name} (c): removing a middle field with its readers leaves the rest working`, async () => {
        const db = await open(FULL);
        const next = without(FULL, ['category', 'label', 'search', 'has_cat']);
        await db.apply(plan(FULL, next, dialect));
        const rows = await db.all('SELECT * FROM catalogue ORDER BY id');
        assertRowsKept(rows);
        assert.ok(!('category' in rows[0]) && !('search' in rows[0]));
        assert.strictEqual(rows[0].cat_1, 'ebike');
        assert.strictEqual(rows[0].brand_norm, 'TORVEL');
        assert.strictEqual(Number(rows[0].speeds), 11);
        await db.insert({ ...ROWS[0], id: 'rec_new', sku: 'B9999' });
        assert.strictEqual((await db.all("SELECT cat_1 FROM catalogue WHERE id = 'rec_new'"))[0].cat_1, 'ebike');
        await db.close();
    });

    test(`${name}: removing a base field takes the stored computed fields that read it along`, async () => {
        const db = await open(FULL);
        const next = without(FULL, ['brand', 'brand_norm', 'label', 'search']);
        const planned = plan(FULL, next, dialect);
        await db.apply(planned);
        const rows = await db.all('SELECT * FROM catalogue ORDER BY id');
        assertRowsKept(rows.map((r) => ({ ...r })));
        assert.ok(!('brand' in rows[0]) && !('brand_norm' in rows[0]));
        assert.strictEqual(rows[0].category, 'ebike');
        const order = planned.ops.filter((o) => o.kind === 'drop').map((o) => o.fieldKey);
        assert.deepStrictEqual(order, ['search', 'label', 'brand_norm', 'brand']);
        await db.close();
    });
}

// ── SQLite ─────────────────────────────────────────────────────────

function openSqlite(extra) {
    const db = memorySqlite();
    applyGuarded(db, planMigration({ tables: [] }, CREATED, { dialect: 'sqlite' }));
    const ins = db.prepare(`INSERT INTO catalogue (${COLS.join(', ')}) VALUES (${COLS.map(() => '?').join(', ')})`);
    const insert = (r) => ins.run(...COLS.map((c) => r[c]));
    db.transaction(() => ROWS.forEach(insert))();
    if (extra) applyGuarded(db, planMigration(CREATED, extra, { dialect: 'sqlite' }));
    return {
        apply: (planned) => applyGuarded(db, planned),
        all: (sql) => db.prepare(sql).all(),
        insert,
        close: () => db.close(),
        db,
    };
}

scenarios('SQLite', 'sqlite', openSqlite);

test('SQLite: the fields added later are VIRTUAL columns, and the plan says so', () => {
    const lite = openSqlite();
    const planned = planMigration(CREATED, FULL, { dialect: 'sqlite' });
    lite.apply(planned);
    const hidden = Object.fromEntries(lite.db.prepare('PRAGMA table_xinfo(catalogue)').all().map((c) => [c.name, c.hidden]));
    assert.strictEqual(hidden.category, 3, 'created with the table: STORED');
    assert.strictEqual(hidden.label, 2, 'added later: VIRTUAL');
    assert.ok(planned.ops.filter((o) => o.kind === 'recompute').every((o) => o.storage === 'virtual'));
    assert.strictEqual(planMigration(CREATED, FULL, { dialect: 'pg' }).ops.find((o) => o.kind === 'recompute').storage, 'trigger', 'Postgres: a plain column the trigger assigns');
    lite.close();
});

test('SQLite: a plan replayed after it already ran is a no-op (the reconcile path)', () => {
    const lite = openSqlite(FULL);
    const next = withExpr(without(FULL, ['has_cat']), 'brand_norm', 'lower(trim(brand))');
    const planned = planMigration(FULL, next, { dialect: 'sqlite' });
    lite.apply(planned);
    const first = lite.all('SELECT * FROM catalogue ORDER BY id');
    lite.apply(planned);
    assert.deepStrictEqual(lite.all('SELECT * FROM catalogue ORDER BY id'), first);
    assert.strictEqual(first[0].label, 'torvel ebike');
    lite.close();
});

// ── Postgres ───────────────────────────────────────────────────────

const pgApp = usePgAppEngine(test);
const OWNER = 'owner-chain';
let appSeq = 0;

async function openPg(extra) {
    const appId = `chain-${++appSeq}`;
    await pgApp.rawQuery(`INSERT INTO studio_apps (id, user_id, engine) VALUES ($1, $2, 'pg')`, [appId, OWNER]);
    const apply = (planned) => pgApp.engine.applyMigration(OWNER, appId, planned.statements, { probes: planned.probes });
    await apply(planMigration({ tables: [] }, CREATED, { dialect: 'pg' }));
    const insert = (r) => pgApp.engine.exec(OWNER, appId,
        `INSERT INTO catalogue (${COLS.join(', ')}) VALUES (${COLS.map(() => '?').join(', ')})`, COLS.map((c) => r[c]));
    for (const r of ROWS) await insert(r);
    if (extra) await apply(planMigration(CREATED, extra, { dialect: 'pg' }));
    return {
        apply,
        all: async (sql) => (await pgApp.engine.query(OWNER, appId, sql)).rows,
        insert,
        close: async () => {},
    };
}

scenarios('Postgres', 'pg', openPg);

// ── The validator ──────────────────────────────────────────────────

test('removing a field a remaining stored computed field reads is refused, with the readers named', () => {
    const { errors } = validateDataModel(without(FULL, ['category']));
    assert.strictEqual(errors.length, 1);
    assert.match(errors[0], /"category"/);
    assert.match(errors[0], /"label"/);
    assert.match(errors[0], /"has_cat"/);
    assert.match(errors[0], /not a column of "catalogue"/);
});

test('a circle of stored computed fields is refused', () => {
    const circle = withExpr(FULL, 'cat_1', "CASE WHEN search LIKE '%x%' THEN 'x' END");
    const { errors } = validateDataModel(circle);
    assert.ok(errors.some((e) => /read each other in a circle: cat_1 → search → label → category → cat_1/.test(e)), errors.join('\n'));
});
