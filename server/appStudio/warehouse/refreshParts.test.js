/**
 * A refresh in parts on the real Postgres app engine (PGlite): for random small change sets at the
 * source (rows changed, added, deleted with a tombstone), a model table refreshed in parts holds
 * exactly what a whole rebuild would make, for every kind of recipe that qualifies (rows of their
 * own with a join, a group, a table of things, a dedupe); a recipe that does not qualify, a joined
 * table that changed and a failing check make the refresh whole and the run says why; the marks
 * survive a whole refresh; and a period rebuilt leaves the other periods as they were.
 *
 * Run: cd server && NODE_ENV=test node --require ./testUtils/registerFeatures.js --test appStudio/warehouse/refreshParts.test.js
 */

const test = require('node:test');
const assert = require('node:assert');

process.env.NODE_ENV = 'test';

const { useWarehouseApp, withEnv } = require('./warehouseApp.testkit');
const { runRefreshJob } = require('./refreshRun.mts');
const { compileRecipe } = require('../../core/dataEngine/queryCompilerRecipe.mts');
const { rowIdKeyOf } = require('./rawRows.mts');
const { phaseGateFindings } = require('./erase.mts');

const ACCESS = { default: 'owner', roles: {}, rowFilters: {} };
const ORDERS = {
    id: 'tbl_ord001', key: 'orders_raw', name: 'Orders (raw)', layer: 'raw', access: ACCESS,
    fields: [
        { id: 'fld_ocust', key: 'customer', name: 'Customer', type: 'text' },
        { id: 'fld_oregn', key: 'region', name: 'Region', type: 'text' },
        { id: 'fld_oamnt', key: 'amount', name: 'Amount', type: 'number' },
        { id: 'fld_oday1', key: 'day', name: 'Day', type: 'date' },
    ],
};
const REGIONS = {
    id: 'tbl_reg001', key: 'regions_raw', name: 'Regions (raw)', layer: 'raw', access: ACCESS,
    fields: [{ id: 'fld_rcode', key: 'code', name: 'Code', type: 'text' }, { id: 'fld_rlabl', key: 'label', name: 'Label', type: 'text' }],
};
const model = (id, key, steps, fields, extra = {}) => ({
    id, key, name: key, layer: 'model', access: { default: 'role', roles: {}, rowFilters: {} },
    recipe: { steps: [{ from: ORDERS.id }, ...steps], refresh: 'manual' },
    fields: fields.map(([k, type]) => ({ id: `fm_${k}`, key: k, name: k, type })),
    ...extra,
});
const ROWS = model('tbl_rows01', 'order_rows', [
    { filter: { filters: [{ field: 'amount', op: 'gt', value: 0 }] } },
    { derive: { double: 'amount * 2' } },
    { join: { table: REGIONS.id, on: [['region', 'code']], cardinality: 'n:1', fields: ['label'] } },
], [['customer', 'text'], ['region', 'text'], ['amount', 'number'], ['day', 'date'], ['double', 'number'], ['label', 'text']]);
const GROUPED = model('tbl_grp001', 'per_customer', [
    { filter: { filters: [{ field: 'amount', op: 'gte', value: 0 }] } },
    { group: { by: ['region', 'customer'], aggregates: { total: 'sum(amount)', n: 'count()', last: 'max(day)' } } },
    { derive: { big: 'total > 100' } },
], [['region', 'text'], ['customer', 'text'], ['total', 'number'], ['n', 'number'], ['last', 'date'], ['big', 'bool']]);
const ENTITY = model('tbl_ent001', 'customers', [
    { entity: { key: ['customer'], columns: ['region'], rule: 'newest', order: 'day', unknown: 'Unknown customer' } },
], [['customer', 'text'], ['region', 'text']]);
const DEDUPE = model('tbl_ddp001', 'latest_order', [
    { dedupe: { by: ['customer'], latest: 'day' } },
], [['customer', 'text'], ['region', 'text'], ['amount', 'number'], ['day', 'date']]);
const TWO_GROUPS = model('tbl_two001', 'per_region', [
    { group: { by: ['region', 'customer'], aggregates: { total: 'sum(amount)' } } },
    { group: { by: ['region'], aggregates: { total: 'sum(total)' } } },
], [['region', 'text'], ['total', 'number']]);
const CHECKED = model('tbl_chk001', 'checked_rows', [], [['customer', 'text'], ['amount', 'number']],
    { checks: [{ kind: 'expression', expr: 'amount < 1000', severity: 'block' }] });
const PERIODS = model('tbl_per001', 'per_day', [
    { group: { by: ['day'], aggregates: { total: 'sum(amount)' } } },
], [['day', 'date'], ['total', 'number']]);

const ALL = [ROWS, GROUPED, ENTITY, DEDUPE, TWO_GROUPS, CHECKED, PERIODS];
const MODEL = { modelVersion: 2, tables: [ORDERS, REGIONS, ...ALL], connectors: [] };
const wh = useWarehouseApp(test, { model: MODEL });

const PARTS_ENV = { STUDIO_WH_PARTS_MIN_ROWS: '1', STUDIO_WH_PARTS_MAX_SHARE: '0' };

function refreshDeps(over = {}) {
    return {
        getApp: async () => wh.app, getModel: async () => MODEL,
        transaction: (app, fn) => wh.transaction(app, fn),
        setCount: async (_app, key, n) => { wh.counts.set(key, n); },
        bumpVersion: async () => { wh.versions++; },
        wait: async () => {},
        enqueue: async () => ({ jobId: '0', existing: false }),
        ...over,
    };
}
const job = (jobId, tableId, over = {}) => ({ ...wh.job(jobId), kind: 'refresh', tableId, sourceId: null, trigger: 'manual', ...over });
const refresh = (jobId, t, over = {}) => runRefreshJob(job(jobId, t.id, over), wh.ctx(), refreshDeps());

/** A small seeded random: the same change sets on every run. */
function random(seed) {
    let s = seed >>> 0;
    return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 2 ** 32; };
}
const pick = (rnd, list) => list[Math.floor(rnd() * list.length)];
const CUSTOMERS = ['c0', 'c1', 'c2', 'c3', 'c4', 'c5', '', '  '];
const REGION_CODES = ['r0', 'r1', 'r2', 'r3'];
const DAYS = ['2026-01-05', '2026-01-20', '2026-02-03', '2026-02-17', '2026-03-01', '2026-03-30'];

/** A raw row as a load writes it, in run `run`. */
async function writeOrder(run, n, values, runNo) {
    const key = `o${n}`;
    await run(`INSERT INTO "orders_raw" (id, created_at, updated_at, "_bf_key", "_bf_hash", "_bf_run", customer, region, amount, day)
        VALUES (?, NOW(), NOW(), ?, ?, ?, ?, ?, ?, CAST(? AS date))
        ON CONFLICT ("_bf_key") DO UPDATE SET "_bf_hash" = EXCLUDED."_bf_hash", "_bf_run" = EXCLUDED."_bf_run", "_bf_deleted_at" = NULL,
            customer = EXCLUDED.customer, region = EXCLUDED.region, amount = EXCLUDED.amount, day = EXCLUDED.day, updated_at = NOW()`,
    [`rw_${key}`, key, `${runNo}-${n}`, runNo, values.customer, values.region, values.amount, values.day]);
}
const orderValues = (rnd) => ({ customer: pick(rnd, CUSTOMERS), region: pick(rnd, REGION_CODES), amount: Math.floor(rnd() * 60) - 5, day: pick(rnd, DAYS) });

async function seed(rnd, rows = 40) {
    await wh.open();
    await wh.transaction(wh.app, async (run) => {
        for (let n = 0; n < rows; n++) await writeOrder(run, n, orderValues(rnd), 1);
        for (const [code, label] of [['r0', 'North'], ['r1', 'East'], ['r2', 'South']]) {
            await run(`INSERT INTO "regions_raw" (id, created_at, updated_at, "_bf_key", "_bf_hash", "_bf_run", code, label) VALUES (?, NOW(), NOW(), ?, ?, 1, ?, ?)`, [`rw_${code}`, code, code, code, label]);
        }
    });
}

/** One change set in run `runNo`: rows changed, added and deleted at the source (a tombstone). */
async function changeSet(rnd, runNo, total) {
    let next = total;
    await wh.transaction(wh.app, async (run) => {
        const n = 1 + Math.floor(rnd() * 6);
        for (let i = 0; i < n; i++) {
            const what = rnd();
            if (what < 0.5) await writeOrder(run, Math.floor(rnd() * next), orderValues(rnd), runNo);
            else if (what < 0.75) await writeOrder(run, next++, orderValues(rnd), runNo);
            else await run(`UPDATE "orders_raw" SET "_bf_deleted_at" = NOW(), "_bf_run" = ? WHERE "_bf_key" = ? AND "_bf_deleted_at" IS NULL`, [runNo, `o${Math.floor(rnd() * next)}`]);
        }
    });
    return next;
}

const fieldList = (t) => ['"id"', ...t.fields.map((f) => `"${f.key}"`)].join(', ');

/** The rows a whole rebuild makes of `t` now, against what the live table holds: both differences. */
async function differences(t) {
    const compiled = compileRecipe(MODEL, t, { access: () => ({ where: '1=1', params: [] }), rowIdKey: rowIdKeyOf(t) });
    return wh.transaction(wh.app, async (run) => {
        const cols = fieldList(t);
        const live = `SELECT ${cols} FROM "${t.key}"`;
        const full = `SELECT ${cols} FROM (${compiled.sql}) AS "q"`;
        const missing = (await run(`SELECT count(*) AS n FROM (${full} EXCEPT ${live}) AS "d"`, compiled.params)).rows[0].n;
        const extra = (await run(`SELECT count(*) AS n FROM (${live} EXCEPT ${full}) AS "d"`, compiled.params)).rows[0].n;
        return { missing: Number(missing), extra: Number(extra) };
    });
}

const QUALIFYING = [ROWS, GROUPED, ENTITY, DEDUPE];

test('in parts equals a whole rebuild over random change sets, deletes at the source included, for rows, a group, a table of things and a dedupe', async () => {
    await withEnv(PARTS_ENV, async () => {
        const rnd = random(20261212);
        await seed(rnd);
        for (const t of QUALIFYING) {
            const first = await refresh('5', t);
            assert.equal(first.status, 'done', JSON.stringify(first));
            assert.deepEqual([first.refreshMode.mode, first.refreshMode.reason], ['whole', 'first']);
        }
        let total = 40;
        for (let round = 1; round <= 12; round++) {
            const runNo = round * 10 + 1;
            total = await changeSet(rnd, runNo, total);
            for (const t of QUALIFYING) {
                const answer = await refresh(String(round * 10 + 5), t);
                assert.equal(answer.status, 'done', `${t.key} round ${round}: ${JSON.stringify(answer)}`);
                assert.equal(answer.refreshMode.mode, 'parts', `${t.key} round ${round}: ${answer.refreshMode.text}`);
                assert.match(answer.refreshMode.text, /^In parts: \d+ changed rows\.$/);
                assert.deepEqual(await differences(t), { missing: 0, extra: 0 }, `${t.key} after round ${round}`);
            }
        }
        // A deleted source row is gone from a table of its own rows.
        const gone = await wh.query('SELECT id FROM "orders_raw" WHERE "_bf_deleted_at" IS NOT NULL');
        assert.ok(gone.length > 0, 'the change sets deleted rows');
        const left = await wh.query(`SELECT count(*)::int AS n FROM "order_rows" WHERE id IN (${gone.map((r) => `'${r.id}'`).join(', ')})`);
        assert.equal(left[0].n, 0);
        assert.deepEqual(phaseGateFindings(await wh.schemaTables(), MODEL), [], 'the state and the maps are in the erase register');
    });
});

test('a refresh in parts writes only the rows the changes touch; the learned and declared indexes stay', async () => {
    await withEnv(PARTS_ENV, async () => {
        await seed(random(7));
        assert.equal((await refresh('5', GROUPED)).status, 'done');
        const before = await wh.query('SELECT id, xmin::text AS x FROM "per_customer" ORDER BY id');
        const oid = await wh.query('SELECT CAST(CAST(to_regclass(\'"per_customer"\') AS oid) AS bigint) AS o');
        await wh.transaction(wh.app, (run) => writeOrder(run, 3, { customer: 'c9', region: 'r9', amount: 7, day: '2026-01-05' }, 11));
        const answer = await refresh('15', GROUPED);
        assert.deepEqual([answer.refreshMode.mode, answer.refreshMode.n], ['parts', 1]);
        const after = await wh.query('SELECT id, xmin::text AS x FROM "per_customer" ORDER BY id');
        const same = after.filter((r) => before.some((b) => b.id === r.id && b.x === r.x));
        assert.ok(after.length - same.length <= 2, 'at most the old and the new group of the changed row were written');
        assert.deepEqual(await wh.query('SELECT CAST(CAST(to_regclass(\'"per_customer"\') AS oid) AS bigint) AS o'), oid, 'no swap: the same table');
        assert.deepEqual(await differences(GROUPED), { missing: 0, extra: 0 });
    });
});

test('a recipe that does not qualify, a joined table that changed, a small table and a setting of 0 refresh whole and say why', async () => {
    await withEnv(PARTS_ENV, async () => {
        await seed(random(3));
        assert.equal((await refresh('5', TWO_GROUPS)).refreshMode.reason, 'two_keys');
        const second = await refresh('6', TWO_GROUPS);
        assert.deepEqual([second.status, second.refreshMode.mode, second.refreshMode.reason], ['done', 'whole', 'two_keys']);
        assert.equal(second.refreshMode.text, 'Whole: two steps each make one row per key.');

        assert.equal((await refresh('7', ROWS)).status, 'done');
        await wh.transaction(wh.app, (run) => run('UPDATE "regions_raw" SET label = \'Noord\', "_bf_run" = 8 WHERE code = \'r0\''));
        const joined = await refresh('9', ROWS);
        assert.deepEqual([joined.refreshMode.mode, joined.refreshMode.reason, joined.refreshMode.table], ['whole', 'joined_changed', 'Regions (raw)']);
        assert.deepEqual(await differences(ROWS), { missing: 0, extra: 0 });
        assert.equal((await refresh('10', ROWS)).refreshMode.mode, 'parts', 'the next one goes in parts again');

        await withEnv({ STUDIO_WH_PARTS_MIN_ROWS: '100000' }, async () => {
            const small = await refresh('12', ROWS);
            assert.deepEqual([small.refreshMode.reason, small.refreshMode.text.startsWith('Whole: the table has ')], ['small', true]);
        });
        await withEnv({ STUDIO_WH_PARTS_MIN_ROWS: '0' }, async () => {
            assert.equal((await refresh('13', ROWS)).refreshMode.reason, 'parts_off');
        });
        assert.equal((await refresh('14', ROWS, { trigger: 'erase' })).refreshMode.reason, 'erased');
    });
});

test('a load still open below the refresh makes it whole, and the next refresh reads the rows of that load again', async () => {
    await withEnv(PARTS_ENV, async () => {
        await seed(random(11));
        const deps = (openBelow) => refreshDeps({ openBelow: async () => openBelow });
        assert.equal((await runRefreshJob(job('5', ROWS.id), wh.ctx(), deps(null))).status, 'done');
        // A load (job 7) still writing: its first rows are in, the refresh (job 9) must not take them as read.
        await wh.transaction(wh.app, (run) => writeOrder(run, 1, { customer: 'c1', region: 'r1', amount: 11, day: '2026-01-05' }, 7));
        const open = await runRefreshJob(job('9', ROWS.id), wh.ctx(), deps(7));
        assert.deepEqual([open.refreshMode.mode, open.refreshMode.reason], ['whole', 'load_running']);
        await wh.transaction(wh.app, (run) => writeOrder(run, 2, { customer: 'c2', region: 'r2', amount: 22, day: '2026-01-05' }, 7));
        const after = await runRefreshJob(job('19', ROWS.id), wh.ctx(), deps(null));
        assert.deepEqual([after.refreshMode.mode, after.refreshMode.n], ['parts', 2], 'both rows of load 7 are read again');
        assert.deepEqual(await differences(ROWS), { missing: 0, extra: 0 });
    });
});

test('a failing block check on the changed rows undoes the merge; the refresh runs whole and the new rows wait', async () => {
    await withEnv(PARTS_ENV, async () => {
        await seed(random(5));
        assert.equal((await refresh('5', CHECKED)).status, 'done');
        const before = await wh.query('SELECT id, amount FROM "checked_rows" ORDER BY id');
        await wh.transaction(wh.app, (run) => writeOrder(run, 4, { customer: 'c4', region: 'r1', amount: 5000, day: '2026-01-05' }, 11));
        const held = await refresh('15', CHECKED);
        assert.deepEqual([held.status, held.errorCode, held.refreshMode.reason], ['failed', 'check_held', 'parts_check']);
        assert.deepEqual(await wh.query('SELECT id, amount FROM "checked_rows" ORDER BY id'), before, 'the live table keeps its rows');
        assert.ok((await wh.schemaTables()).includes('_bf_next_tbl_chk001'), 'the new rows wait in the next table');
        const again = await refresh('16', CHECKED);
        assert.deepEqual([again.errorCode, again.refreshMode.reason], ['check_held', 'held'], 'while rows wait, a refresh is whole');
    });
});

test('rebuilding a period remakes its rows from the raw rows and leaves the other periods untouched', async () => {
    await withEnv(PARTS_ENV, async () => {
        await seed(random(9));
        assert.equal((await refresh('5', PERIODS)).status, 'done');
        const live = () => wh.query('SELECT day::text AS day, total, xmin::text AS x FROM "per_day" ORDER BY day');
        const before = await live();
        // The source changes in January and in March; only February is rebuilt.
        await wh.transaction(wh.app, async (run) => {
            await run('UPDATE "orders_raw" SET amount = amount + 1000, "_bf_run" = 11 WHERE day IN (CAST(\'2026-01-05\' AS date), CAST(\'2026-02-03\' AS date), CAST(\'2026-03-01\' AS date))');
        });
        const answer = await refresh('15', PERIODS, { trigger: 'rebuild', payload: { field: 'day', from: '2026-02-01', to: '2026-02-28' } });
        assert.equal(answer.status, 'done', JSON.stringify(answer));
        assert.deepEqual([answer.refreshMode.mode, answer.refreshMode.from, answer.refreshMode.to], ['period', '2026-02-01', '2026-02-28']);
        assert.match(answer.refreshMode.text, /^Rebuilt 2026-02-01 to 2026-02-28: \d+ rows\.$/);
        const after = await live();
        for (const row of after) {
            const was = before.find((b) => b.day === row.day);
            if (row.day.startsWith('2026-02')) assert.notEqual(row.x, was.x, `${row.day} was written again`);
            else assert.deepEqual(row, was, `${row.day} is untouched, though its source rows changed`);
        }
        const feb = (rows) => rows.find((r) => r.day === '2026-02-03')?.total;
        if (feb(before) !== undefined) assert.equal(Number(feb(after)), Number(feb(before)) + 1000 * (await wh.query('SELECT count(*)::int AS n FROM "orders_raw" WHERE day = CAST(\'2026-02-03\' AS date) AND "_bf_deleted_at" IS NULL'))[0].n);
        const bad = await refresh('16', PERIODS, { trigger: 'rebuild', payload: { field: 'day', from: '2026-02-31', to: '2026-03-01' } });
        assert.equal(bad.errorCode, 'period_invalid');
        const { runProblem } = require('./runProblem.mts');
        assert.equal(runProblem(bad.errorCode, bad.error, { status: 'failed' }).text, 'The period to rebuild is not a date field with a start and an end.');
        // A keyed table's marks are gone after a period: the next refresh is whole.
        assert.equal((await refresh('17', PERIODS)).refreshMode.reason, 'first');
    });
});

test('the owner sees how many rows a period holds before and after, and a rebuild queues once with its period', async () => {
    const { previewPeriod, queuePeriodRebuild } = require('./periodRebuildView.mts');
    await withEnv(PARTS_ENV, async () => {
        await seed(random(9));
        assert.equal((await refresh('5', PERIODS)).status, 'done');
        const queued = [];
        const audits = [];
        let runs = [];
        const deps = {
            getModel: async () => MODEL,
            availability: async () => ({ ok: true }), appEngine: async () => 'pg', serverEngine: () => 'pg',
            read: (app, sql, params) => wh.transaction(app, async (run) => (await run(sql, params)).rows),
            queue: { enqueue: async (j) => { queued.push(j); return { jobId: '40', existing: false }; }, listRuns: async () => runs },
            audit: async (...a) => { audits.push(a); },
        };
        const feb = { field: 'day', from: '2026-02-01', to: '2026-02-28' };
        const days = (await wh.query('SELECT count(DISTINCT day)::int AS n FROM "orders_raw" WHERE "_bf_deleted_at" IS NULL AND day BETWEEN CAST(\'2026-02-01\' AS date) AND CAST(\'2026-02-28\' AS date)'))[0].n;
        await wh.transaction(wh.app, (run) => run('UPDATE "orders_raw" SET day = CAST(\'2026-02-10\' AS date), "_bf_run" = 11 WHERE day = CAST(\'2026-01-05\' AS date)'));
        const preview = await previewPeriod(wh.app, PERIODS.id, feb, deps);
        assert.deepEqual(preview, { ...feb, rowsNow: days, rowsAfter: days + 1 });
        const refusal = async (p, code) => assert.rejects(previewPeriod(wh.app, PERIODS.id, p, deps), (e) => e.code === code);
        await refusal({ ...feb, field: 'total' }, 'period_field');
        await refusal({ ...feb, from: '2026-03-01' }, 'period_range');
        await refusal({ ...feb, to: '2026-02-30' }, 'period_range');
        await assert.rejects(previewPeriod(wh.app, 'tbl_none', feb, deps), (e) => e.code === 'table_not_found');

        assert.deepEqual(await queuePeriodRebuild(wh.app, PERIODS.id, feb, 'u1', deps), { jobId: '40' });
        assert.deepEqual([queued[0].trigger, queued[0].kind, queued[0].tableId, queued[0].payload], ['rebuild', 'refresh', PERIODS.id, feb]);
        assert.equal(audits[0][0], 'studio_wh_period_rebuild');
        runs = [{ tableId: PERIODS.id, status: 'queued' }];
        await assert.rejects(queuePeriodRebuild(wh.app, PERIODS.id, feb, 'u1', deps), (e) => e.code === 'refresh_busy');
        runs = [{ tableId: PERIODS.id, status: 'failed', errorCode: 'check_held' }];
        await assert.rejects(queuePeriodRebuild(wh.app, PERIODS.id, feb, 'u1', deps), (e) => e.code === 'held_waiting');
        assert.equal(queued.length, 1);
    });
});

test('every refresh transaction sets the ceilings of the app: memory per sort and parallel workers', async () => {
    const { ceilingStatements } = require('./refreshCeilings.mts');
    assert.deepEqual(ceilingStatements(), ["SET LOCAL work_mem = '256MB'", 'SET LOCAL max_parallel_workers_per_gather = 2']);
    await withEnv({ STUDIO_WH_REFRESH_WORK_MEM_MB: '0', STUDIO_WH_REFRESH_PARALLEL_WORKERS: '0' }, async () => assert.deepEqual(ceilingStatements(), []));
    await wh.open();
    const set = await wh.transaction(wh.app, async (run) => {
        for (const sql of ceilingStatements()) await run(sql);
        return (await run('SELECT current_setting(\'work_mem\') AS m, current_setting(\'max_parallel_workers_per_gather\') AS w')).rows[0];
    });
    assert.deepEqual(set, { m: '256MB', w: '2' });
});
