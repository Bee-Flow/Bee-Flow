/**
 * The backfill job and its dry run (deriveBackfill.mts) on both engines (SQLite in memory and
 * Postgres through PGlite) with the real rules, the real guarded updates and the real job store
 * (on its own PGlite, as the job table lives in the core database).
 *
 * What it pins: every row gets its derived fields, a page at a time, each page one batch; a second
 * run writes nothing; only one job runs per table; a failing page fails the job and keeps what was
 * written, and the next run does the rest; a job that is no longer the running one stops; the dry
 * run counts and shows what would change and writes nothing.
 *
 * Run: cd server && node --require ./testUtils/registerFeatures.js --test appStudio/derive/deriveBackfill.test.js
 */

'use strict';

process.env.NODE_ENV = 'test';

const test = require('node:test');
const assert = require('node:assert/strict');

const { bootLinkedEngines, useEngineAsAppStore } = require('../../testUtils/linkedEngines.testkit');
const { usePglitePool } = require('../../testUtils/pglitePool');
const { validateDataModel } = require('../dataModel');
const { writeRecordBatch } = require('../actionExecutor/records');
const { makeTableJobStore, TABLE_JOBS_DDL } = require('../../stores/studioAppData/tableJobs.mts');
const { startBackfill, backfillStatus, dryRunBackfill, PAGE_ROWS } = require('./deriveBackfill.mts');
const { PENDING_LINK } = require('./deriveLinks.mts');
const { tryRules } = require('./deriveTry.mts');
const { distinctValues } = require('./deriveRows.mts');

const app = { id: 'app-bfl', userId: 'owner-1', organizationId: 'org-1' };
const SUPPLIERS = { id: 'tbl_bsp00001', key: 'suppliers', name: 'Suppliers', fields: [{ id: 'fld_bspname1', key: 'name', name: 'Name', type: 'text' }] };
const RULES = [
    { id: 'dr_speeds01', kind: 'regex', target: 'speeds', from: 'description', patterns: ['\\b(\\w+)\\s?SPD\\b'] },
    { id: 'dr_categ001', kind: 'keywords', target: 'category', from: 'description', otherwise: 'other', cases: [{ value: 'bike', patterns: ['\\bBIKE\\b'] }] },
    { id: 'dr_geared01', kind: 'expr', target: 'geared', expr: '!isEmpty(speeds)' },
    { id: 'dr_suppl001', kind: 'link', target: 'supplier_ref', from: 'supplier', table: SUPPLIERS.id, matchField: 'name' },
];
const PRICES = {
    id: 'tbl_bfl00001', key: 'price_rows', name: 'Price rows', derive: RULES,
    fields: [
        { id: 'fld_bflcode1', key: 'code', name: 'Code', type: 'text' },
        { id: 'fld_bfldesc1', key: 'description', name: 'Description', type: 'text' },
        { id: 'fld_bflsupp1', key: 'supplier', name: 'Supplier', type: 'text' },
        { id: 'fld_bflspd01', key: 'speeds', name: 'Speeds', type: 'number', subtype: 'integer' },
        { id: 'fld_bflcat01', key: 'category', name: 'Category', type: 'text' },
        { id: 'fld_bflgear1', key: 'geared', name: 'Geared', type: 'bool' },
        { id: 'fld_bflnote1', key: 'note', name: 'Note', type: 'text' },
        { id: 'fld_bflsref1', key: 'supplier_ref', name: 'Supplier link', type: 'relation', relation: { table: SUPPLIERS.id } },
    ],
};
const MODEL = { modelVersion: 1, tables: [SUPPLIERS, PRICES] };
const ctx = { app, model: MODEL, table: PRICES };
const OWNER = { viewer: { id: app.userId, role: 'owner' }, multiRow: true, derive: false };

const { pg, close } = usePglitePool();
const closers = [close];
let engines;
let jobs;
test.after(async () => { for (const end of closers.reverse()) await end(); });

test('(setup) the model on both engines and the job table', async () => {
    assert.deepEqual(validateDataModel(MODEL).errors, []);
    engines = await bootLinkedEngines(MODEL, closers);
    await pg.exec(`CREATE TABLE studio_apps (id TEXT PRIMARY KEY); INSERT INTO studio_apps (id) VALUES ('${app.id}')`);
    for (const sql of TABLE_JOBS_DDL) await pg.exec(sql);
    jobs = makeTableJobStore({ query: (sql, params) => pg.query(sql, params) });
});

const seed = (n) => Array.from({ length: n }, (_, i) => ({
    code: String(i).padStart(6, '0'),
    description: i % 5 === 4 ? `BELL ${i}` : `BIKE ${(i % 12) + 1}SPD`,
    supplier: i % 2 ? 'North' : 'South',
    note: 'typed by hand',
}));

/** Both engines in turn, each with `n` rows that have no derived field yet. */
async function onBoth(n, fn) {
    for (const engine of Object.values(engines)) {
        await engine.run('DELETE FROM "price_rows"', []);
        await engine.run('DELETE FROM "suppliers"', []);
        await pg.exec('DELETE FROM studio_app_table_jobs');
        const restore = useEngineAsAppStore(engine);
        try {
            const rows = seed(n);
            for (let at = 0; at < rows.length; at += 1000) await writeRecordBatch(app, MODEL, PRICES, rows.slice(at, at + 1000), OWNER);
            await fn(engine);
        } finally { restore(); }
    }
}

const stored = (engine) => engine.all('SELECT id, code, speeds, category, geared, note, supplier_ref, updated_at FROM "price_rows" ORDER BY code', []);
const truthy = (v) => v === true || v === 1 || v === '1' || v === 't';

/** The store's batch, counted: one call per page that changed. */
function countingBatch() {
    const dbStore = require('../../stores/studioAppDbStore');
    const calls = [];
    return { calls, batch: (o, a, statements) => { calls.push(statements.length); return dbStore.batch(o, a, statements); } };
}

test('every row gets its derived fields, a page at a time, and the job reports what it did', async () => {
    await onBoth(2500, async (engine) => {
        const counted = countingBatch();
        let bumps = 0;
        const started = await startBackfill(ctx, { jobs, batch: counted.batch, bumpVersion: async () => { bumps += 1; } });
        assert.deepEqual([typeof started.jobId, started.status], ['string', 'running']);
        await started.finished;
        const job = await backfillStatus(ctx, { jobs });
        assert.deepEqual([job.jobId, job.status, job.rows, job.done, job.changed, job.errors], [started.jobId, 'done', 2500, 2500, 2500, 0], engine.dialect);
        assert.ok(job.startedAt && job.endedAt);
        assert.deepEqual(counted.calls, [PAGE_ROWS, PAGE_ROWS, 500], 'one batch per page');
        assert.equal(bumps, 3, 'the data version goes up after every page that changed');

        const rows = await stored(engine);
        const suppliers = new Map((await engine.all('SELECT id, name FROM "suppliers"', [])).map((s) => [String(s.id), s.name]));
        assert.equal(suppliers.size, 2, 'the link rule made each supplier once');
        rows.forEach((r, i) => {
            const bell = i % 5 === 4;
            assert.equal(r.speeds === null ? null : Number(r.speeds), bell ? null : (i % 12) + 1, `speeds of row ${i}`);
            assert.equal(r.category, bell ? 'other' : 'bike');
            assert.equal(truthy(r.geared), !bell);
            assert.equal(suppliers.get(String(r.supplier_ref)), i % 2 ? 'North' : 'South');
            assert.equal(r.note, 'typed by hand', 'only the rules\' fields are written');
        });

        const again = await startBackfill(ctx, { jobs, batch: counted.batch });
        await again.finished;
        const second = await backfillStatus(ctx, { jobs });
        assert.deepEqual([second.status, second.done, second.changed], ['done', 2500, 0], 'a second run writes nothing');
        assert.deepEqual(counted.calls.length, 3, 'no batch at all');
        assert.deepEqual(await stored(engine), rows, 'no row rewritten');
    });
});

test('a rule that fails on rows is counted in the job, and the other rows are written', async () => {
    await onBoth(10, async (engine) => {
        await engine.run('UPDATE "price_rows" SET description = ? WHERE code IN (?, ?)', ['BIKE XLSPD', '000000', '000001']);
        const started = await startBackfill(ctx, { jobs });
        await started.finished;
        const job = await backfillStatus(ctx, { jobs });
        assert.deepEqual([job.status, job.done, job.changed, job.errors], ['done', 10, 10, 2], engine.dialect);
        const rows = await stored(engine);
        assert.deepEqual([rows[0].speeds, rows[0].category], [null, 'bike']);
    });
});

test('one job per table: a second start is refused while the first runs', async () => {
    await onBoth(1500, async () => {
        const dbStore = require('../../stores/studioAppDbStore');
        let release;
        const gate = new Promise((resolve) => { release = resolve; });
        let reads = 0;
        // The first page read of the job waits; the count before it does not.
        const query = async (...a) => { reads += 1; if (reads === 2) await gate; return dbStore.query(...a); };
        const first = await startBackfill(ctx, { jobs, query });
        await assert.rejects(startBackfill(ctx, { jobs }), (e) => e.status === 409 && e.code === 'derive_busy');
        assert.equal((await backfillStatus(ctx, { jobs })).status, 'running');
        release();
        await first.finished;
        assert.equal((await backfillStatus(ctx, { jobs })).status, 'done');
        const next = await startBackfill(ctx, { jobs });
        await next.finished;
    });
});

test('a page that fails fails the job and keeps what was written; the next run does the rest', async () => {
    await onBoth(2500, async (engine) => {
        const counted = countingBatch();
        const failing = (o, a, statements) => { if (counted.calls.length === 1) throw new Error('database away'); return counted.batch(o, a, statements); };
        const started = await startBackfill(ctx, { jobs, batch: failing });
        await started.finished;
        const job = await backfillStatus(ctx, { jobs });
        assert.deepEqual([job.status, job.done, job.changed], ['failed', 1000, 1000], engine.dialect);
        assert.match(job.error, /stopped on an error/);
        assert.doesNotMatch(job.error, /database away/, 'the owner reads a sentence, not the database\'s words');
        assert.equal(Number((await engine.all('SELECT COUNT(*) AS n FROM "price_rows" WHERE category IS NOT NULL', []))[0].n), 1000);

        const again = await startBackfill(ctx, { jobs });
        await again.finished;
        const second = await backfillStatus(ctx, { jobs });
        assert.deepEqual([second.status, second.done, second.changed], ['done', 2500, 1500]);
    });
});

test('a job that is no longer the running one stops after its page', async () => {
    await onBoth(2500, async (engine) => {
        const counted = countingBatch();
        let beats = 0;
        const fading = { ...jobs, beat: async (id, p) => { beats += 1; if (beats === 2) await pg.query("UPDATE studio_app_table_jobs SET status = 'interrupted', ended_at = NOW() WHERE id = $1", [id]); return jobs.beat(id, p); } };
        const started = await startBackfill(ctx, { jobs: fading, batch: counted.batch });
        await started.finished;
        assert.equal(counted.calls.length, 2, `${engine.dialect}: the third page was never written`);
        const job = await backfillStatus(ctx, { jobs });
        assert.deepEqual([job.status, job.done], ['interrupted', 1000], 'the last progress it wrote while running');
    });
});

test('the dry run counts and shows what would change, and writes nothing', async () => {
    await onBoth(1200, async (engine) => {
        const before = await stored(engine);
        const dry = await dryRunBackfill(ctx, { sample: 3 }, { jobs });
        assert.deepEqual([dry.dryRun, dry.rows, dry.wouldChange, dry.errors, dry.total, dry.sample.length], [true, 1200, 1200, 0, 1200, 3], engine.dialect);
        const shown = dry.sample[0];
        assert.ok(before.some((r) => String(r.id) === shown.id));
        assert.deepEqual(shown.before, { speeds: null, category: null, geared: null, supplier_ref: null });
        assert.deepEqual(Object.keys(shown.after), ['speeds', 'category', 'geared', 'supplier_ref']);
        assert.equal(shown.after.supplier_ref, PENDING_LINK, 'a supplier that would be made');
        assert.deepEqual(await stored(engine), before, 'nothing written');
        assert.equal((await engine.all('SELECT id FROM "suppliers"', [])).length, 0, 'no linked row made');
        assert.equal(await backfillStatus(ctx, { jobs }), null, 'a dry run is no job');

        const run = await startBackfill(ctx, { jobs });
        await run.finished;
        const after = await dryRunBackfill(ctx, {}, { jobs });
        assert.deepEqual([after.rows, after.wouldChange, after.sample], [1200, 0, []]);

        // Unsaved rules instead of the table's own.
        const tried = await dryRunBackfill(ctx, { rules: [{ ...RULES[1], cases: [{ value: 'box', patterns: ['\\bBIKE\\b'] }] }] }, { jobs });
        assert.equal(tried.wouldChange, 1200 - 240, 'every bike would be renamed, the bells stay "other"');
        assert.deepEqual(Object.keys(tried.sample[0].after), ['category']);
    });
});

test('the dry run looks at no more rows than its limit, and says how many the table has', async () => {
    await onBoth(1200, async () => {
        process.env.STUDIO_DERIVE_DRY_RUN_ROWS = '500';
        try {
            const dry = await dryRunBackfill(ctx, {}, { jobs });
            assert.deepEqual([dry.rows, dry.wouldChange, dry.total], [500, 500, 1200]);
        } finally { delete process.env.STUDIO_DERIVE_DRY_RUN_ROWS; }
    });
});

test('a try-out and a sample of values read stored rows: only the fields asked for, and nothing is written', async () => {
    await onBoth(40, async (engine) => {
        const before = await stored(engine);
        const tried = await tryRules(ctx, { rules: [RULES[0]], sample: 3 });
        assert.deepEqual(tried.rows.map((r) => Object.keys(r.input).sort()), [['description', 'id'], ['description', 'id'], ['description', 'id']], engine.dialect);
        // Rows come in the order of their ids, so each is judged by its own description.
        const speedsIn = (text) => { const found = /(\d+)SPD/.exec(text); return found ? Number(found[1]) : null; };
        assert.deepEqual(tried.rows.map((r) => r.output.speeds), tried.rows.map((r) => speedsIn(r.input.description)));
        assert.equal(tried.fill.speeds, Math.round((tried.rows.filter((r) => r.output.speeds !== null).length / 3) * 1000) / 1000);
        const description = PRICES.fields.find((f) => f.key === 'description');
        const values = await distinctValues(app, PRICES, description, { limit: 5, scan: 30 });
        assert.equal(values.length, 5);
        assert.ok(values.every((v) => /^(BIKE \d+SPD|BELL \d+)$/.test(v)), engine.dialect);
        assert.equal((await distinctValues(app, PRICES, description, { limit: 500, scan: 20 })).length <= 20, true, 'no more rows are looked at than scan allows');
        assert.deepEqual(await stored(engine), before);
    });
});

test('a try-out without rules gives the stored rows, and one may fill a field the designer has not saved', async () => {
    await onBoth(10, async (engine) => {
        const plain = await tryRules(ctx, { rules: [], sample: 2 });
        assert.equal(plain.rows.length, 2, engine.dialect);
        assert.deepEqual(Object.keys(plain.rows[0].input).sort(), ['category', 'code', 'description', 'geared', 'id', 'note', 'speeds', 'supplier', 'supplier_ref']);
        assert.deepEqual(plain.fill, {});
        const draftRule = { id: 'dr_series01', kind: 'split', target: 'series', from: 'description', separator: ' ', position: 0 };
        await assert.rejects(tryRules(ctx, { rules: [draftRule], sample: 2 }), (e) => e.status === 422);
        const drafted = await tryRules(ctx, { rules: [draftRule], sample: 2, fields: [{ key: 'series', type: 'text' }] });
        assert.deepEqual(drafted.rows.map((r) => r.output.series), drafted.rows.map((r) => r.input.description.split(' ')[0]));
        // A draft field never replaces a saved one, and a draft relation is not taken.
        const kept = await tryRules(ctx, { rules: [draftRule], sample: 1, fields: [{ key: 'series', type: 'text' }, { key: 'speeds', type: 'text' }, { key: 'other_ref', type: 'relation' }] });
        assert.equal(kept.rows.length, 1);
    });
});

test('a table without rules has nothing to run', async () => {
    const plain = { ...ctx, table: { ...PRICES, derive: undefined } };
    await assert.rejects(startBackfill(plain, { jobs }), (e) => e.status === 409 && e.code === 'no_derive_rules');
    await assert.rejects(dryRunBackfill(plain, {}, { jobs }), (e) => e.code === 'no_derive_rules');
});
