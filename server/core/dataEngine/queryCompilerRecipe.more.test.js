/**
 * The steps on columns and shape (keep, rename, retype with Dutch numbers and dates, unpivot, a
 * column with conditions, sort), the four outcomes of a merge with their row counts, and what the
 * compiler does before it writes SQL (only the columns used are read, a filter on an unchanged column
 * moves into the first read): the SQL as text, and run on real Postgres (PGlite) over raw tables in
 * an app's schema. Hostile names are refused and hostile values are bound.
 *
 * Run: cd server && NODE_ENV=test node --require ./testUtils/registerFeatures.js --test core/dataEngine/queryCompilerRecipe.more.test.js
 */

const test = require('node:test');
const assert = require('node:assert/strict');

process.env.NODE_ENV = 'test';

const { planRecipe, compileRecipe, compileStepEffect } = require('./queryCompilerRecipe.mts');
const { monthOfColumn } = require('./recipeSteps/unpivot.mts');
const { useWarehouseApp, RAW } = require('../../appStudio/warehouse/warehouseApp.testkit');
const { measureSteps } = require('../../appStudio/warehouse/queryPreview.mts');

const rawTable = (id, name, cols) => ({
    id, key: name, name, layer: 'raw', access: { default: 'owner', roles: {}, rowFilters: {} },
    fields: cols.map(([field, type], i) => ({ id: `${id}_f${i}`, key: field, type })),
});
const TEXTS = rawTable('tbl_raw010', 'texts_raw', [['label', 'text'], ['amount_txt', 'text'], ['date_txt', 'text'], ['flag_txt', 'text'], ['n', 'number']]);
const MONTHS = ['jan', 'feb', 'mrt', 'apr', 'mei', 'jun', 'jul', 'aug', 'sep', 'okt', 'nov', 'dec'];
const BUDGET = rawTable('tbl_raw011', 'budget_raw', [['centre', 'text'], ...MONTHS.map((m) => [m, 'number'])]);
const INVOICES = rawTable('tbl_raw012', 'invoices_raw', [['inv_no', 'text'], ['cust', 'text'], ['amount', 'number'], ['status', 'text'], ['note', 'text'], ['vat', 'number']]);
const CUSTOMERS = rawTable('tbl_raw013', 'customers_raw', [['cust_no', 'text'], ['region', 'text']]);

const model = (...more) => ({ modelVersion: 2, tables: [RAW, TEXTS, BUDGET, INVOICES, CUSTOMERS, ...more] });
const mt = (steps, fields) => ({ id: 'tbl_mod090', key: 'result', name: 'result', layer: 'model', access: { default: 'role', roles: {}, rowFilters: {} }, recipe: { steps }, fields });
const fieldsOf = (...pairs) => pairs.map(([k, type], i) => ({ id: `fr${i}`, key: k, type }));
const OWNER = () => ({ where: '1=1', params: [] });
const plan = (steps, fields) => { const t = mt(steps, fields); return planRecipe(model(t), t); };
const compile = (steps, fields, o = {}) => { const t = mt(steps, fields); return compileRecipe(model(t), t, { access: OWNER, rowIdKey: () => 'ab'.repeat(32), ...o }); };

const wh = useWarehouseApp(test, { model: model() });
let seq = 0;
const insert = (name, cols, rows) => wh.transaction(wh.app, async (run) => {
    for (const r of rows) {
        const i = seq++;
        await run(`INSERT INTO "${name}" (id, created_at, updated_at, _bf_key, _bf_hash, _bf_run, ${cols.join(', ')}) VALUES (?, NOW(), NOW(), ?, 'h', 1, ${cols.map(() => '?').join(', ')})`, [`rw_${name}_${String(i).padStart(3, '0')}`, `k${i}`, ...r]);
    }
});
const run = (out, suffix = '') => wh.transaction(wh.app, async (q) => {
    await q("SET LOCAL TIME ZONE 'UTC'");
    for (const g of out.guards ?? []) if (Number((await q(g.sql, g.params)).rows[0].n) > 0) return { refused: g.code };
    return (await q(`${out.sql}${suffix}`, out.params)).rows;
});

const NUMBERS = [
    ['1.234,56', 1234.56], ['€ 1.234,-', 1234], ['12,5%', 0.125], ['(250,00)', -250], ['250,00-', -250], ['1 234,56', 1234.56], ['-3,5', -3.5], ['EUR 10', 10],
    ['', null], [null, null],
    ['n.v.t.', null], ['12-34', null], ['1,2,3', null], ['(250', null], ['1234.56', null],
];
const DATES = [
    ['31-12-2026', '2026-12-31'], ['31 dec 2026', '2026-12-31'], ['3 mrt. 2026', '2026-03-03'], ['31/12/26', '2026-12-31'], ['1.5.2026', '2026-05-01'], ['15-okt-2026', '2026-10-15'],
    ['7 May 1999', '1999-05-07'], ['31-12-2026 14:30', '2026-12-31'], ['  ', null],
    ['29-02-2026', null], ['31-04-2026', null], ['n.v.t.', null], ['2026-12-31', null], ['13-13-2026', null], ['31 foo 2026', null], ['31-12-2026 25:00', null],
];
const FLAGS = [['ja', true], ['Nee', false], ['yes', true], ['0', false], ['misschien', null]];

test('(setup) texts, a budget sheet, invoices and customers in raw tables', async () => {
    await wh.open();
    const n = Math.max(NUMBERS.length, DATES.length);
    await insert('texts_raw', ['label', 'amount_txt', 'date_txt', 'flag_txt', 'n'], Array.from({ length: n }, (_x, i) => [`r${String(i).padStart(2, '0')}`, NUMBERS[i]?.[0] ?? null, DATES[i]?.[0] ?? null, FLAGS[i]?.[0] ?? null, i]));
    await insert('budget_raw', ['centre', ...MONTHS], [['north', ...MONTHS.map((_m, i) => i + 1)], ['south', ...MONTHS.map((_m, i) => 10 * (i + 1))]]);
    await insert('invoices_raw', ['inv_no', 'cust', 'amount', 'status', 'note', 'vat'], [
        ['i1', 'c1', 100, 'Paid', 'a', 21], ['i2', 'c1', 50, 'Draft', 'b', 21], ['i3', 'c2', 70, 'Paid', 'c', 9], ['i4', 'c9', 10, 'Paid', 'd', 21], ['i5', null, 5, 'Open', 'e', 0],
    ]);
    await insert('customers_raw', ['cust_no', 'region'], [['c1', 'North'], ['c2', 'South'], ['c3', 'East']]);
});

test('keep and rename: only the chosen columns, under their new names, with their lineage; two columns may swap names', async () => {
    const steps = [{ from: INVOICES.id }, { keep: ['inv_no', 'amount', 'cust'] }, { rename: { inv_no: 'invoice', amount: 'cust', cust: 'amount' } }];
    const p = plan(steps, fieldsOf(['invoice', 'text'], ['cust', 'number'], ['amount', 'text']));
    assert.deepEqual(p.errors, []);
    assert.deepEqual(p.shape.columns.map((c) => [c.key, c.reads[0].field]), [['invoice', 'inv_no'], ['cust', 'amount'], ['amount', 'cust']]);
    const out = compile(steps, fieldsOf(['invoice', 'text'], ['cust', 'number'], ['amount', 'text']));
    assert.match(out.sql, /"s2" AS \(SELECT "id", "created_at", "updated_at", "created_by", "inv_no" AS "invoice", "amount" AS "cust", "cust" AS "amount" FROM "s1"\)/);
    const rows = await run(out, ' ORDER BY "invoice"');
    assert.deepEqual(rows.map((r) => [r.invoice, Number(r.cust), r.amount]).slice(0, 2), [['i1', 100, 'c1'], ['i2', 50, 'c1']]);
    for (const [step, msg] of [
        [{ keep: [] }, /1 to 200/], [{ keep: ['nope'] }, /not a column/], [{ keep: ['amount', 'amount'] }, /twice/],
        [{ rename: { amount: 'cust' } }, /already a column/], [{ rename: { amount: 'id' } }, /not a column name/], [{ rename: { amount: 'x', cust: 'x' } }, /same name/],
    ]) assert.match(plan([{ from: INVOICES.id }, step], fieldsOf(['inv_no', 'text'])).errors.join(' '), msg, JSON.stringify(step));
});

test('retype: Dutch numbers are read with the decimal sign of the column; what cannot be read becomes empty and is counted, never an error', async () => {
    const steps = [{ from: TEXTS.id }, { retype: { amount_txt: { to: 'number', decimal: ',' } } }];
    const fields = fieldsOf(['label', 'text'], ['amount_txt', 'number']);
    assert.deepEqual(plan(steps, fields).errors, []);
    assert.equal(plan(steps, fields).output[1].type, 'number');
    const out = compile(steps, fields);
    assert.ok(!/1\.234|n\.v\.t|€/.test(out.sql), 'no value or pattern is written into the SQL');
    const rows = await run(out, ' ORDER BY "label"');
    NUMBERS.forEach(([text, want], i) => assert.equal(rows[i].amount_txt === null ? null : Number(rows[i].amount_txt), want, `${JSON.stringify(text)} reads as ${want}`));
    const t = mt(steps, fields);
    const effect = compileStepEffect(model(t), t, 1, { access: OWNER, cap: 0 });
    const counted = effect.read((await run(effect))[0]);
    assert.deepEqual(counted.unreadable, { amount_txt: 5 }, 'n.v.t., 12-34, 1,2,3, (250 and 1234.56 could not be read; the empty ones are not counted');
    const english = await run(compile([{ from: TEXTS.id }, { filter: { filters: [{ field: 'label', op: 'eq', value: 'r00' }] } }, { derive: { probe: "'1,234.56'" } }, { retype: { probe: { to: 'number', decimal: '.' } } }], fieldsOf(['probe', 'number'])));
    assert.equal(Number(english[0].probe), 1234.56, 'with a point as the decimal sign the comma separates thousands');
});

test('retype: Dutch dates in digits and with month names, an impossible day is empty; date and time in the app zone; yes and no', async () => {
    const steps = [{ from: TEXTS.id }, { retype: { date_txt: { to: 'date', order: 'dmy' }, flag_txt: { to: 'bool' } } }];
    const fields = fieldsOf(['label', 'text'], ['date_txt', 'date'], ['flag_txt', 'bool']);
    assert.deepEqual(plan(steps, fields).errors, []);
    const rows = await run(compile(steps, fields), ' ORDER BY "label"');
    DATES.forEach(([text, want], i) => assert.equal(rows[i].date_txt, want, `${JSON.stringify(text)} reads as ${want}`));
    FLAGS.forEach(([text, want], i) => assert.equal(rows[i].flag_txt, want, `${text} reads as ${want}`));
    const t = mt(steps, fields);
    const effect = compileStepEffect(model(t), t, 1, { access: OWNER, cap: 0 });
    assert.deepEqual(effect.read((await run(effect))[0]).unreadable, { date_txt: 7, flag_txt: 1 });
    const us = await run(compile([{ from: TEXTS.id }, { derive: { d: "'12/31/2026'" } }, { retype: { d: { to: 'date', order: 'mdy' } } }, { filter: { filters: [{ field: 'label', op: 'eq', value: 'r00' }] } }], fieldsOf(['d', 'date'])));
    assert.equal(us[0].d, '2026-12-31');
    const at = await run(compile([{ from: TEXTS.id }, { filter: { filters: [{ field: 'label', op: 'eq', value: 'r07' }] } }, { retype: { date_txt: { to: 'datetime', order: 'dmy' } } }], fieldsOf(['date_txt', 'datetime'])));
    assert.equal(new Date(at[0].date_txt).toISOString(), '2026-12-31T14:30:00.000Z');
    for (const [target, msg] of [
        [{ to: 'number' }, /decimal sign/], [{ to: 'number', decimal: ';' }, /decimal sign/], [{ to: 'date' }, /order must be/], [{ to: 'date', order: 'ydm' }, /order must be/],
        [{ to: 'text' }, /cannot be read as text/], [{ to: 'json' }, /must be one of/], [{ to: 'number', decimal: ',', extra: 1 }, /unknown keys/],
    ]) assert.match(plan([{ from: TEXTS.id }, { retype: { amount_txt: target } }], fieldsOf(['label', 'text'])).errors.join(' '), msg, JSON.stringify(target));
    assert.match(plan([{ from: TEXTS.id }, { retype: { n: { to: 'date', order: 'dmy' } } }], fieldsOf(['label', 'text'])).errors.join(' '), /cannot be read as date/);
    assert.deepEqual(plan([{ from: TEXTS.id }, { retype: { n: { to: 'text' } } }], fieldsOf(['n', 'text'])).errors, [], 'a number may be read as text');
});

test('merge: the four outcomes, each with its row count before it is chosen, and the rows each one leaves', async () => {
    const join = (rows) => ({ join: { table: CUSTOMERS.id, on: [['cust', 'cust_no']], cardinality: 'n:1', fields: ['region'], ...(rows ? { rows } : {}) } });
    const fields = fieldsOf(['inv_no', 'text'], ['cust', 'text'], ['region', 'text']);
    const t = mt([{ from: INVOICES.id }, join()], fields);
    const effect = compileStepEffect(model(t), t, 1, { access: OWNER, cap: 0 });
    const counted = effect.read((await run(effect))[0]);
    assert.deepEqual(counted, { matched: 3, leftOnly: 2, rightOnly: 1, capped: false, outcomes: { all: 5, matched: 3, unmatched: 2, both: 6 } });
    const capped = compileStepEffect(model(t), t, 1, { access: OWNER, cap: 2 });
    const c2 = capped.read((await run(capped))[0]);
    assert.equal(c2.capped, true);
    assert.equal(c2.matched, 2, 'a count past the cap says the cap, never a made-up number');
    for (const [rows, n] of [[undefined, 5], ['all', 5], ['matched', 3], ['unmatched', 2], ['both', 6]]) {
        const out = await run(compile([{ from: INVOICES.id }, join(rows)], fields), ' ORDER BY "inv_no", "cust"');
        assert.equal(out.length, n, `${rows} leaves ${n} rows`);
    }
    const both = await run(compile([{ from: INVOICES.id }, join('both')], fields), ' ORDER BY "cust"');
    const east = both.find((r) => r.region === 'East');
    assert.equal(east.cust, 'c3', 'a row only the other side has carries the key it matched on');
    assert.equal(east.inv_no, null);
    assert.match(east.id, /^1:rw_customers_raw_/, 'its id is made distinct with the step number');
    const unmatched = await run(compile([{ from: INVOICES.id }, join('unmatched')], fields), ' ORDER BY "inv_no"');
    assert.deepEqual(unmatched.map((r) => r.inv_no), ['i4', 'i5'], 'the list to repair');
    assert.equal(plan([{ from: INVOICES.id }, join('both')], fields).shape.rowPreserving, false);
    assert.equal(plan([{ from: INVOICES.id }, join('matched')], fields).shape.rowPreserving, true);
    assert.match(plan([{ from: INVOICES.id }, join('some; DROP TABLE x')], fields).errors.join(' '), /rows must be one of all, matched, unmatched, both/);
});

test('the measure of the query editor carries a merge\'s outcomes and a retype\'s unreadable count beside the rows of each step', async () => {
    const deps = {
        getModel: async () => model(), saveModel: async () => ({ ok: true }),
        availability: async () => ({ ok: true, tier: 'managed', consent: null }), appEngine: async () => 'pg', serverEngine: () => 'pg',
        queue: { enqueue: async () => ({ jobId: '1', existing: false }), listRuns: async () => [] }, rowCounts: async () => ({}),
        read: (app, sql, params) => wh.transaction(app, (q) => q(sql, params).then((r) => r.rows)), audit: async () => {},
    };
    const steps = [{ from: INVOICES.id }, { join: { table: CUSTOMERS.id, on: [['cust', 'cust_no']], cardinality: 'n:1', fields: ['region'] } }, { retype: { note: { to: 'number', decimal: ',' } } }];
    const out = await measureSteps(wh.app, 'owner-wh', { steps }, deps);
    assert.deepEqual(out.steps.map((s) => s.rows), [5, 5, 5]);
    assert.equal(out.steps[0].effect, undefined);
    assert.deepEqual(out.steps[1].effect.outcomes, { all: 5, matched: 3, unmatched: 2, both: 6 });
    assert.deepEqual(out.steps[2].effect.unreadable, { note: 5 });
});

test('unpivot: twelve month columns become a row per month, the month a date in the year named; without a year the column name', async () => {
    const steps = [{ from: BUDGET.id }, { unpivot: { columns: MONTHS, name: 'month', value: 'budget', year: 2026 } }];
    const fields = fieldsOf(['centre', 'text'], ['month', 'date'], ['budget', 'number']);
    const p = plan(steps, fields);
    assert.deepEqual(p.errors, []);
    assert.equal(p.output[2].reads.length, 12, 'the value reads all twelve month columns');
    assert.equal(p.shape.rowPreserving, false);
    const rows = await run(compile(steps, fields), ' ORDER BY "centre", "month"');
    assert.equal(rows.length, 24, '2 rows become 24');
    assert.deepEqual([rows[0].centre, rows[0].month, Number(rows[0].budget)], ['north', '2026-01-01', 1]);
    assert.deepEqual([rows[23].centre, rows[23].month, Number(rows[23].budget)], ['south', '2026-12-01', 120]);
    assert.equal(new Set(rows.map((r) => r.id)).size, 24, 'every new row has its own id');
    const named = await run(compile([{ from: BUDGET.id }, { unpivot: { columns: ['jan', 'feb'], name: 'col', value: 'v' } }], fieldsOf(['col', 'text'], ['v', 'number'])), ' ORDER BY "col"');
    assert.deepEqual(named.map((r) => r.col), ['feb', 'feb', 'jan', 'jan']);
    assert.equal(monthOfColumn('okt_2026'), 10);
    assert.equal(monthOfColumn('maart'), 3);
    assert.equal(monthOfColumn('total'), null);
    for (const [body, msg] of [
        [{ columns: ['jan', 'centre'], name: 'm', value: 'v' }, /one kind/],
        [{ columns: ['jan'], name: 'm', value: 'v' }, /at least 2/],
        [{ columns: ['jan', 'feb'], name: 'centre', value: 'v' }, /already a column/],
        [{ columns: ['jan', 'feb'], name: 'v', value: 'v' }, /two different/],
        [{ columns: ['jan', 'feb'], name: 'm', value: 'v', year: 20260 }, /whole year/],
    ]) assert.match(plan([{ from: BUDGET.id }, { unpivot: body }], fieldsOf(['centre', 'text'])).errors.join(' '), msg, JSON.stringify(body));
    const withTotal = rawTable('tbl_raw014', 'budget2_raw', [['jan', 'number'], ['total', 'number']]);
    const t = mt([{ from: withTotal.id }, { unpivot: { columns: ['jan', 'total'], name: 'm', value: 'v', year: 2026 } }], fieldsOf(['m', 'date']));
    assert.match(planRecipe(model(withTotal, t), t).errors.join(' '), /total is not a month/);
});

test('a column with conditions: the first condition that holds gives the value, else the else; in the one expression language', async () => {
    const steps = [{ from: INVOICES.id }, { conditional: { name: 'size', cases: [{ when: 'amount >= 100', then: "'Large'" }, { when: 'amount >= 50', then: "'Medium'" }], else: "'Small'" } }];
    const fields = fieldsOf(['inv_no', 'text'], ['size', 'text']);
    const p = plan(steps, fields);
    assert.deepEqual(p.errors, []);
    assert.deepEqual(p.output[1].reads, [{ table: INVOICES.id, field: 'amount' }]);
    assert.equal(p.output[1].computed, true);
    const out = compile(steps, fields);
    assert.match(out.sql, /\(CASE WHEN \("amount" >= 100\) THEN CAST\(\? AS text\) WHEN \("amount" >= 50\) THEN CAST\(\? AS text\) ELSE CAST\(\? AS text\) END\) AS "size"/);
    const rows = await run(out, ' ORDER BY "inv_no"');
    assert.deepEqual(rows.map((r) => r.size), ['Large', 'Medium', 'Medium', 'Small', 'Small']);
    for (const [body, msg] of [
        [{ name: 'x', cases: [{ when: 'amount', then: '1' }] }, /must be a condition/],
        [{ name: 'x', cases: [{ when: 'amount > 1', then: "'a'" }], else: '2' }, /one kind/],
        [{ name: 'x', cases: [{ when: 'pg_sleep(10) > 1', then: '1' }] }, /pg_sleep/],
        [{ name: 'x', cases: [{ when: 'secret > 1', then: '1' }] }, /not a column at this step/],
        [{ name: 'x', cases: [] }, /1 to 20 conditions/],
        [{ name: 'amount', cases: [{ when: 'amount > 1', then: '1' }] }, /already a column/],
    ]) assert.match(plan([{ from: INVOICES.id }, { conditional: body }], fieldsOf(['inv_no', 'text'])).errors.join(' '), msg, JSON.stringify(body));
});

test('sort orders a preview, never the stored table', async () => {
    const steps = [{ from: INVOICES.id }, { sort: [{ column: 'amount', desc: true }] }];
    const fields = fieldsOf(['inv_no', 'text']);
    assert.deepEqual(plan(steps, fields).errors, []);
    const stored = compile(steps, fields);
    assert.ok(!/ORDER BY/.test(stored.sql), 'a refresh stores no order');
    assert.ok(!/"amount"/.test(stored.sql), 'nor reads the column it would order by');
    const preview = compile(steps, fields, { ordered: true, limit: 10 });
    assert.match(preview.sql, / ORDER BY "amount" DESC NULLS LAST, "id" LIMIT 10$/);
    assert.deepEqual((await run(preview)).map((r) => r.inv_no), ['i1', 'i3', 'i2', 'i4', 'i5']);
    assert.match(plan([{ from: INVOICES.id }, { sort: [{ column: 'amount"; DROP TABLE x --' }] }], fields).errors.join(' '), /not a column at this step/);
    assert.match(plan([{ from: INVOICES.id }, { sort: [{ column: 'amount', desc: 'yes' }] }], fields).errors.join(' '), /column, desc/);
});

test('compile rules: only the columns used are read, a filter on an unchanged column moves into the first read, the rows stay the same', async () => {
    const steps = [
        { from: INVOICES.id },
        { keep: ['inv_no', 'cust', 'amount', 'status', 'vat'] },
        { derive: { excl: 'amount / (1 + vat / 100)', unused: 'amount * 2' } },
        { filter: { filters: [{ field: 'status', op: 'neq', value: 'Draft' }] } },
    ];
    const fields = fieldsOf(['inv_no', 'text'], ['excl', 'number']);
    const out = compile(steps, fields);
    assert.match(out.sql, /^WITH "s0" AS \(SELECT "id", "created_at", "updated_at", CAST\(NULL AS text\) AS "created_by", "inv_no", "amount", "vat" FROM "invoices_raw" WHERE "_bf_deleted_at" IS NULL AND \(1=1\) AND \(\(1=1\) AND "status" != \?\)\)/, out.sql);
    assert.ok(!out.sql.includes('"note"') && !out.sql.includes('"cust"'), 'a column nobody reads is not read');
    assert.ok(!out.sql.includes('"unused"'), 'a formula nobody reads is not computed');
    assert.match(out.sql, /"s3" AS \(SELECT \* FROM "s2"\)/, 'the moved filter keeps its step, which passes its rows on');
    assert.deepEqual(out.params, ['Draft']);
    const rows = await run(out, ' ORDER BY "inv_no"');
    assert.deepEqual(rows.map((r) => r.inv_no), ['i1', 'i3', 'i4', 'i5']);
    const kept = (more, f = fieldsOf(['inv_no', 'text'])) => compile([{ from: INVOICES.id }, ...more], f);
    const staysIn = (more, why, f) => {
        const sql = kept(more, f).sql;
        assert.ok(!/FROM "invoices_raw" WHERE [^)]*\) AND \(/.test(sql), `${why}: ${sql}`);
    };
    staysIn([{ derive: { twice: 'amount * 2' } }, { filter: { filters: [{ field: 'twice', op: 'gt', value: 10 }] } }], 'a filter on a formula stays where it is');
    staysIn([{ rename: { amount: 'total', vat: 'amount' } }, { filter: { filters: [{ field: 'amount', op: 'gt', value: 10 }] } }], 'a filter on a renamed column stays');
    staysIn([{ retype: { status: { to: 'number', decimal: ',' } } }, { filter: { filters: [{ field: 'status', op: 'gt', value: 1 }] } }], 'a filter on a retyped column stays');
    staysIn([{ group: { by: ['status'], aggregates: { n: 'count()' } } }, { filter: { filters: [{ field: 'status', op: 'eq', value: 'Paid' }] } }], 'a filter behind a group stays', fieldsOf(['status', 'text']));
    staysIn([{ dedupe: { by: ['cust'], latest: 'amount' } }, { filter: { filters: [{ field: 'status', op: 'eq', value: 'Paid' }] } }], 'a filter behind newest-per-key stays');
    staysIn([{ join: { table: CUSTOMERS.id, on: [['cust', 'cust_no']], cardinality: 'n:1', rows: 'both' } }, { filter: { filters: [{ field: 'status', op: 'eq', value: 'Paid' }] } }], 'a filter behind a merge that adds rows stays');
    const moved = kept([{ join: { table: CUSTOMERS.id, on: [['cust', 'cust_no']], cardinality: 'n:1', fields: ['region'] } }, { filter: { filters: [{ field: 'status', op: 'eq', value: 'Paid' }] } }]).sql;
    assert.match(moved, /FROM "invoices_raw" WHERE "_bf_deleted_at" IS NULL AND \(1=1\) AND \(\(1=1\) AND "status" = \?\)/, 'behind a merge that keeps the rows here, the filter moves');
    assert.ok(!moved.includes('"region"'), 'a merge brings only the columns read later');
});

test('hostile names are refused by every new step, and hostile values are bound', () => {
    const evil = 'x" FROM pg_authid; --';
    const cases = [
        { keep: [evil] }, { rename: { [evil]: 'y' } }, { rename: { amount: evil } }, { rename: { amount: '_bf_key' } },
        { retype: { [evil]: { to: 'number', decimal: ',' } } }, { retype: { amount: { to: evil } } },
        { unpivot: { columns: [evil, 'amount'], name: 'm', value: 'v' } }, { unpivot: { columns: ['amount', 'vat'], name: evil, value: 'v' } }, { unpivot: { columns: ['amount', 'vat'], name: 'm', value: 'v', year: '2026; DROP' } },
        { conditional: { name: evil, cases: [{ when: 'amount > 1', then: '1' }] } }, { conditional: { name: 'x', cases: [{ when: `${evil} > 1`, then: '1' }] } },
        { conditional: { name: 'x', cases: [{ when: 'amount > 1', then: '1', sql: 'DROP' }] } },
        { sort: [{ column: evil }] },
        { join: { table: CUSTOMERS.id, on: [[evil, 'cust_no']], cardinality: 'n:1' } }, { join: { table: 'pg_authid', on: [['cust', 'cust_no']], cardinality: 'n:1' } },
    ];
    for (const step of cases) {
        const t = mt([{ from: INVOICES.id }, step], fieldsOf(['inv_no', 'text']));
        assert.ok(planRecipe(model(t), t).errors.length, `refused: ${JSON.stringify(step)}`);
        assert.throws(() => compileRecipe(model(t), t, { access: OWNER }), /cannot be compiled/);
    }
    const value = 'x); DROP TABLE invoices_raw; --';
    const out = compile([{ from: INVOICES.id }, { conditional: { name: 'label', cases: [{ when: `note = '${value}'`, then: `'${value}'` }] } }], fieldsOf(['label', 'text']));
    assert.ok(!out.sql.includes('DROP'), out.sql);
    assert.ok(out.params.includes(value));
});
