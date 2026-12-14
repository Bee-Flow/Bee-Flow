/**
 * Storage per month (monthParts.mts) on the real Postgres app engine (PGlite): the threshold decides at
 * a whole refresh; a model table stored per month holds exactly the rows of its twin stored plain after
 * a whole refresh, refreshes in parts (a new month, rows without a date, deletes at the source), a
 * period rebuilt (whole months swapped in as parts, a part of a month in place) and an erase; a key
 * without the date is checked at every refresh; and on the measure world a table stored per month
 * answers every question as the plain one, row rules included.
 *
 * Run: cd server && NODE_ENV=test node --require ./testUtils/registerFeatures.js --test appStudio/warehouse/monthParts.test.js
 */

const test = require('node:test');
const assert = require('node:assert');

process.env.NODE_ENV = 'test';

const { useWarehouseApp, modelWorld, withEnv } = require('./warehouseApp.testkit');
const { modelTablesView } = require('./modelTables.mts');
const { modelSpeedView } = require('./modelSpeed.mts');
const { runRefreshJob } = require('./refreshRun.mts');
const { rowIdOf } = require('./rawRows.mts');
const { phaseGateFindings } = require('./erase.mts');
const { eraseFromModels } = require('./modelCopies.mts');
const { monthFieldOf, partitionMinRows, wantsMonths, toMonths, isLivePartName } = require('./monthParts.mts');
const { swapTableOf } = require('./shadowSwap.mts');

const ACCESS = { default: 'owner', roles: {}, rowFilters: {} };
const LINES = {
    id: 'tbl_lns001', key: 'lines_raw', name: 'Lines (raw)', layer: 'raw', access: ACCESS,
    fields: [
        { id: 'fld_lline', key: 'line', name: 'Line', type: 'text' },
        { id: 'fld_lcust', key: 'customer', name: 'Customer', type: 'text' },
        { id: 'fld_lamnt', key: 'amount', name: 'Amount', type: 'number' },
        { id: 'fld_lsold', key: 'sold', name: 'Sold on', type: 'date' },
    ],
};
const FIELDS = ['line', 'customer', 'amount', 'sold'];
const modelTable = (id, key, extra = {}) => ({
    id, key, name: key, layer: 'model', access: { default: 'role', roles: {}, rowFilters: {} },
    recipe: { steps: [{ from: LINES.id }, { filter: { filters: [{ field: 'amount', op: 'gte', value: 0 }] } }], refresh: 'manual' },
    fields: LINES.fields.map((f) => ({ ...f, id: `${id.slice(4, 8)}_${f.key}` })),
    ...extra,
});
const MONTHLY = modelTable('tbl_mon001', 'lines_monthly');
const PLAIN = modelTable('tbl_pln001', 'lines_plain');
const KEYED = modelTable('tbl_key001', 'lines_keyed', { keys: [['line'], ['line', 'sold']] });
const MODEL = { modelVersion: 2, tables: [LINES, MONTHLY, PLAIN, KEYED], connectors: [] };
const wh = useWarehouseApp(test, { model: MODEL });

/** Per month from one row on for MONTHLY and KEYED, never for PLAIN; refreshes in parts from one row on. */
const envOf = (t, o) => ({ STUDIO_WH_PARTS_MIN_ROWS: '1', STUDIO_WH_PARTS_MAX_SHARE: '0', STUDIO_WH_PARTITION_MIN_ROWS: o.min ?? (t === PLAIN ? '0' : '1'), STUDIO_WH_PARTITION_MAX_PARTS: o.maxParts ?? '1200' });
let jobNo = 0;
async function refresh(t, o = {}) {
    jobNo += 10;
    const job = { ...wh.job(String(jobNo)), kind: 'refresh', tableId: t.id, sourceId: null, trigger: o.trigger ?? 'manual', payload: o.payload ?? null };
    const deps = {
        getApp: async () => wh.app, getModel: async () => MODEL, transaction: (app, fn) => wh.transaction(app, fn),
        setCount: async () => {}, bumpVersion: async () => {}, wait: async () => {}, enqueue: async () => ({ jobId: '0', existing: false }),
    };
    return withEnv(envOf(t, o), () => runRefreshJob(job, wh.ctx(), deps));
}
/** The next run number at the source: above every job so far, below the next refresh. */
const nextRun = () => jobNo + 5;

/** Rows `from`..`to` of the source in run `run`, under the ids a load gives them: dates over January to May, every 13th without one. */
async function writeLines(from, to, run, o = {}) {
    const ids = Array.from({ length: to - from + 1 }, (_x, i) => rowIdOf(LINES.id, `l${from + i}`));
    await wh.transaction(wh.app, (tx) => tx(`INSERT INTO "lines_raw" (id, created_at, updated_at, "_bf_key", "_bf_hash", "_bf_run", line, customer, amount, sold)
        SELECT CAST(? AS jsonb) ->> (g - CAST(? AS int)), NOW(), NOW(), 'l' || g, CAST(? AS text) || '-' || g, CAST(? AS int), COALESCE(CAST(? AS text), 'L' || g), 'c' || (g % 7), (g * 37) % 101,
               CASE WHEN g % 13 = 0 THEN NULL ELSE CAST(COALESCE(CAST(? AS text), '2026-01-03') AS date) + (g * 5) % 150 END
          FROM generate_series(CAST(? AS int), CAST(? AS int)) AS g
        ON CONFLICT ("_bf_key") DO UPDATE SET "_bf_hash" = EXCLUDED."_bf_hash", "_bf_run" = EXCLUDED."_bf_run", "_bf_deleted_at" = NULL,
            line = EXCLUDED.line, amount = EXCLUDED.amount + 1, sold = EXCLUDED.sold`,
    [JSON.stringify(ids), from, String(run), run, o.line ?? null, o.start ?? null, from, to]));
}

const kindOf = async (key) => (await wh.query(`SELECT relkind::text AS k FROM pg_class WHERE oid = to_regclass('"${key}"')`))[0]?.k;
const partsOf = async (key) => (await wh.query(`SELECT c.relname AS name, c.oid::bigint AS oid FROM pg_inherits i JOIN pg_class c ON c.oid = i.inhrelid
    WHERE i.inhparent = to_regclass('"${key}"') ORDER BY c.relname`)).map((r) => ({ name: r.name, oid: String(r.oid) }));
const monthOf = (p) => (p.name.endsWith('_none') ? 'none' : p.name.slice(-6));
const cols = FIELDS.map((f) => `"${f}"`).join(', ');
/** The rows the two tables differ by, both ways, and their counts. */
async function differ(a = MONTHLY, b = PLAIN) {
    const one = await wh.query(`SELECT count(*)::int AS n FROM (SELECT id, ${cols} FROM "${a.key}" EXCEPT SELECT id, ${cols} FROM "${b.key}") AS d`);
    const two = await wh.query(`SELECT count(*)::int AS n FROM (SELECT id, ${cols} FROM "${b.key}" EXCEPT SELECT id, ${cols} FROM "${a.key}") AS d`);
    const n = await wh.query(`SELECT (SELECT count(*) FROM "${a.key}")::int AS a, (SELECT count(*) FROM "${b.key}")::int AS b`);
    return { missing: one[0].n, extra: two[0].n, same: n[0].a === n[0].b };
}
const SAME = { missing: 0, extra: 0, same: true };

test('the date a table is stored by, and the threshold: 5,000,000 rows by default, 0 never', () => {
    assert.equal(partitionMinRows(), 5_000_000);
    assert.deepEqual(monthFieldOf(MONTHLY), { key: 'sold', type: 'date' });
    const twoDates = { ...MONTHLY, fields: [...MONTHLY.fields, { id: 'f_x', key: 'paid', type: 'datetime' }] };
    assert.equal(monthFieldOf(twoDates), null, 'two dates and no measure reads one');
    assert.deepEqual(monthFieldOf({ ...twoDates, fields: twoDates.fields.map((f) => (f.key === 'paid' ? { ...f, indexed: true, indexReason: 'measure_date' } : f)) }), { key: 'paid', type: 'datetime' });
    const steps = (s) => ({ ...MONTHLY, recipe: { steps: [{ from: LINES.id }, s] } });
    assert.equal(monthFieldOf(steps({ entity: { key: ['customer'], columns: [], rule: 'newest', order: 'sold', unknown: 'x' } })), null, 'a table of things');
    assert.equal(monthFieldOf(steps({ picture: { every: 'month' } })), null, 'a picture in time');
    assert.equal(monthFieldOf({ ...MONTHLY, layer: 'raw' }), null);
    const table = swapTableOf(MONTHLY);
    assert.equal(wantsMonths(table, 4_999_999), false);
    assert.equal(wantsMonths(table, 5_000_000), true);
    withEnvSync({ STUDIO_WH_PARTITION_MIN_ROWS: '0' }, () => assert.equal(wantsMonths(table, 10 ** 9), false));
});
function withEnvSync(values, fn) {
    const was = process.env.STUDIO_WH_PARTITION_MIN_ROWS;
    Object.assign(process.env, values);
    try { fn(); } finally { if (was === undefined) delete process.env.STUDIO_WH_PARTITION_MIN_ROWS; else process.env.STUDIO_WH_PARTITION_MIN_ROWS = was; }
}

test('a whole refresh decides: per month at or above the threshold, plain below it, and back; a refresh in parts that would cross runs whole', async () => {
    await wh.open();
    await writeLines(1, 120, nextRun());
    const first = await refresh(MONTHLY, { min: '120' });
    assert.equal(first.status, 'done', JSON.stringify(first));
    assert.equal(await kindOf(MONTHLY.key), 'p');
    const parts = await partsOf(MONTHLY.key);
    assert.deepEqual(parts.map(monthOf).sort(), ['202601', '202602', '202603', '202604', '202605', 'none'], JSON.stringify(parts));
    assert.ok(parts.every((p) => isLivePartName(p.name)), 'the parts carry their live names after the swap');
    assert.equal(first.refreshMode.parts, 5, 'the run record says how many month parts');
    assert.deepEqual(await wh.query(`SELECT count(*)::int AS n FROM "${MONTHLY.key}"`), [{ n: 120 }]);

    const below = await refresh(MONTHLY, { min: '121' });
    assert.equal(below.status, 'done');
    assert.equal(await kindOf(MONTHLY.key), 'r', 'below the threshold it is stored plain again');
    assert.equal(below.refreshMode.parts, undefined);
    assert.deepEqual(await partsOf(MONTHLY.key), []);
    assert.equal((await refresh(MONTHLY, { min: '1' })).refreshMode.parts, 5);
    // The table card and the Speed panel say it too; an index's size is that of its parts' indexes.
    const { world, modelDeps } = modelWorld(wh);
    world.model = MODEL;
    const cards = (await modelTablesView(wh.app, modelDeps)).tables;
    assert.deepEqual(cards.map((x) => [x.id, x.storage]), [[MONTHLY.id, { parts: 5 }], [PLAIN.id, null], [KEYED.id, null]]);
    const speed = await modelSpeedView(wh.app, MONTHLY.id, modelDeps, { store: { shapesOf: async () => [], decisionsOf: async () => [] } });
    assert.deepEqual(speed.storage, { parts: 5 });
    assert.ok(speed.indexes.find((ix) => ix.reason === 'row_id').bytes > 0);

    await writeLines(3, 4, nextRun());
    const parts1 = await refresh(MONTHLY, { min: '1' });
    assert.deepEqual([parts1.refreshMode.mode, parts1.refreshMode.parts], ['parts', 5]);
    await writeLines(5, 6, nextRun());
    const crossing = await refresh(MONTHLY, { min: '0' });
    assert.deepEqual([crossing.refreshMode.mode, crossing.refreshMode.reason], ['whole', 'storage'], crossing.refreshMode.text);
    assert.equal(await kindOf(MONTHLY.key), 'r');
    assert.deepEqual(phaseGateFindings(await wh.schemaTables(), MODEL), []);
});

test('a table whose rows fall in more months than the cap stays plain, says why, and a refresh in parts leaves it so', async () => {
    await wh.open();
    await writeLines(1, 120, nextRun());
    const capped = { min: '1', maxParts: '4' };
    assert.equal((await refresh(MONTHLY, capped)).status, 'done');
    assert.equal(await kindOf(MONTHLY.key), 'r', 'five months, four parts at most: plain');
    const { world, modelDeps } = modelWorld(wh);
    world.model = MODEL;
    const speedOf = () => withEnv({ STUDIO_WH_PARTITION_MAX_PARTS: capped.maxParts }, () => modelSpeedView(wh.app, MONTHLY.id, modelDeps, { store: { shapesOf: async () => [], decisionsOf: async () => [] } }));
    assert.deepEqual((await speedOf()).storage, { months: 5, maxParts: 4 });
    await writeLines(3, 4, nextRun());
    const parts = await refresh(MONTHLY, capped);
    assert.equal(parts.refreshMode.mode, 'parts', parts.refreshMode.text);
    assert.equal(await kindOf(MONTHLY.key), 'r');
    // A raised cap: the next refresh stores it per month; lowered again, a refresh in parts runs whole and makes it plain.
    assert.equal((await refresh(MONTHLY, { min: '1', maxParts: '5' })).refreshMode.reason, 'storage');
    assert.equal(await kindOf(MONTHLY.key), 'p');
    await writeLines(5, 6, nextRun());
    const over = await refresh(MONTHLY, capped);
    assert.deepEqual([over.refreshMode.mode, over.refreshMode.reason], ['whole', 'storage'], over.refreshMode.text);
    assert.equal(await kindOf(MONTHLY.key), 'r');
});

test('stored per month or plain, the rows are the same after a whole refresh, refreshes in parts, a period rebuilt and an erase', async () => {
    await wh.open();
    await writeLines(1, 150, nextRun());
    for (const t of [MONTHLY, PLAIN]) assert.equal((await refresh(t)).status, 'done');
    assert.equal(await kindOf(MONTHLY.key), 'p');
    assert.equal(await kindOf(PLAIN.key), 'r');
    assert.deepEqual(await differ(), SAME, 'after a whole refresh');

    // Changed rows, new rows of a new month (July), rows without a date, a row deleted at the source.
    const rounds = [[[10, 14]], [[151, 160, { start: '2026-07-01' }]], [[26, 26], [39, 39]], [[60, 70, { start: '2025-12-20' }]]];
    for (const [i, writes] of rounds.entries()) {
        const run = nextRun();
        for (const [from, to, o] of writes) await writeLines(from, to, run, o);
        if (i === 2) await wh.transaction(wh.app, (tx) => tx('UPDATE "lines_raw" SET "_bf_deleted_at" = NOW(), "_bf_run" = ? WHERE "_bf_key" = \'l7\'', [run]));
        for (const t of [MONTHLY, PLAIN]) {
            const answer = await refresh(t);
            assert.equal(answer.refreshMode.mode, 'parts', `${t.key} round ${i}: ${answer.refreshMode.text}`);
        }
        assert.deepEqual(await differ(), SAME, `after round ${i} in parts`);
    }
    const months = (await partsOf(MONTHLY.key)).map(monthOf);
    assert.ok(months.includes('202607') && months.includes('202512'), `a part for each new month: ${months}`);

    // March rebuilt whole: its part is swapped, April is not touched though its source rows changed.
    const run = nextRun();
    await wh.transaction(wh.app, (tx) => tx('UPDATE "lines_raw" SET amount = amount + 500, "_bf_run" = ? WHERE sold >= DATE \'2026-03-01\' AND sold < DATE \'2026-05-01\'', [run]));
    const before = await partsOf(MONTHLY.key);
    const april = () => wh.query(`SELECT id, xmin::text AS x FROM "${MONTHLY.key}" WHERE sold >= DATE '2026-04-01' AND sold < DATE '2026-05-01' ORDER BY id`);
    const aprilBefore = await april();
    const march = { field: 'sold', from: '2026-03-01', to: '2026-03-31' };
    const [m, p] = [await refresh(MONTHLY, { trigger: 'rebuild', payload: march }), await refresh(PLAIN, { trigger: 'rebuild', payload: march })];
    assert.equal(m.status, 'done', JSON.stringify(m));
    assert.deepEqual([m.refreshMode.mode, m.inserted, m.deleted], ['period', p.inserted, p.deleted], 'the same counts as in place');
    const after = await partsOf(MONTHLY.key);
    const oid = (list, month) => list.find((x) => x.name.endsWith(month))?.oid;
    assert.notEqual(oid(after, '202603'), oid(before, '202603'), 'March is a new part');
    assert.equal(oid(after, '202604'), oid(before, '202604'), 'April keeps its part');
    assert.deepEqual(await april(), aprilBefore, 'and its rows');
    assert.ok(after.every((x) => isLivePartName(x.name)));
    assert.ok(Number((await wh.query(`SELECT count(*)::int AS n FROM "${MONTHLY.key}" WHERE sold >= DATE '2026-03-01' AND sold < DATE '2026-04-01' AND amount >= 500`))[0].n) > 0, 'March holds the new values');
    assert.deepEqual(await differ(), SAME, 'after March was rebuilt');
    const stats = await wh.query(`SELECT reltuples::int AS n FROM pg_class WHERE relname = '${after.find((x) => x.name.endsWith('202603')).name}'`);
    assert.ok(stats[0].n > 0, 'the new part was analysed before it was used');

    // A part of April, in place.
    const part = { field: 'sold', from: '2026-04-10', to: '2026-04-20' };
    for (const t of [MONTHLY, PLAIN]) assert.equal((await refresh(t, { trigger: 'rebuild', payload: part })).status, 'done');
    assert.deepEqual(await differ(), SAME, 'after a part of April was rebuilt');

    // An erase reaches every part.
    const keys = ['l11', 'l40', 'l151', 'l13'];
    await wh.transaction(wh.app, (tx) => eraseFromModels(tx, { tableId: LINES.id, keys, model: MODEL }));
    const ids = keys.map((k) => `'${rowIdOf(LINES.id, k)}'`).join(', ');
    assert.deepEqual(await wh.query(`SELECT count(*)::int AS n FROM "${MONTHLY.key}" WHERE id IN (${ids})`), [{ n: 0 }]);
    assert.deepEqual(await differ(), SAME, 'after an erase');
    assert.deepEqual(phaseGateFindings(await wh.schemaTables(), MODEL), [], 'every part is in the erase register');
});

test('a key without the date is checked at every refresh: rows that repeat it fail the refresh and the table keeps its rows', async () => {
    await wh.open();
    await writeLines(1, 60, nextRun());
    assert.equal((await refresh(KEYED)).status, 'done');
    const unique = await wh.query(`SELECT c.relname AS name, i.indisunique AS u FROM pg_index i JOIN pg_class c ON c.oid = i.indexrelid
        WHERE i.indrelid = to_regclass('"${KEYED.key}"') AND c.relname LIKE 'uq_%' ORDER BY c.relname`);
    assert.deepEqual(unique.map((r) => r.u), [false, true], 'a key with the date stays a unique index; one without is checked');
    const rows = async () => wh.query(`SELECT id, line FROM "${KEYED.key}" ORDER BY id`);
    const kept = await rows();
    // Two rows with the same line: in parts, and whole.
    await writeLines(70, 71, nextRun(), { line: 'L5' });
    const parts = await refresh(KEYED);
    assert.deepEqual([parts.status, parts.errorCode], ['failed', 'keys_not_unique'], JSON.stringify(parts));
    assert.match(parts.error, /keeps its previous rows/);
    assert.deepEqual(await rows(), kept);
    const whole = await refresh(KEYED, { min: '2' });
    assert.deepEqual([whole.status, whole.errorCode], ['failed', 'keys_not_unique']);
    assert.deepEqual(await rows(), kept);
    assert.equal(await kindOf(KEYED.key), 'p');
});

test('on the measure world a table stored per month answers every question as stored plain, row rules included', async () => {
    const { openSummaryWorld, SALES } = require('../../testUtils/summaryWorld.testkit');
    const { OWNER } = require('../../testUtils/measureWorld.testkit');
    const { compileAccessFilter } = require('../../core/dataEngine/accessFilter');
    const { world, model } = await openSummaryWorld();
    try {
        const ruled = JSON.parse(JSON.stringify(model));
        ruled.tables.find((t) => t.key === 'sales').access.roles.rep = { read: 'all' };
        ruled.tables.find((t) => t.key === 'sales').access.rowFilters = { rep: 'record.region == "north"' };
        const REP = { role: 'rep', viewer: { id: 'u4' } };
        const questions = [
            { measures: ['total', 'n', 'avg_amount'], by: [{ date: 'sold_on', level: 'month' }] },
            { measures: ['paid_total', 'low', 'high'], by: [{ field: 'region' }], filters: [{ field: 'sold_on', op: 'gte', value: '2026-03-01' }, { field: 'sold_on', op: 'lt', value: '2026-05-01' }] },
            { measures: ['buyers', 'n_amount'], by: [{ field: 'status' }] },
            { measures: ['total'], by: [{ date: 'sold_on', level: 'quarter' }, { field: 'customer' }] },
        ];
        const ask = async () => {
            const out = [];
            for (const q of questions) for (const who of [OWNER, REP]) out.push((await world.run({ kind: 'measures', ...q }, who, ruled)).rows);
            const filter = compileAccessFilter(ruled.tables.find((t) => t.key === 'sales'), 'rep', REP.viewer, 'read');
            out.push((await world.engine.query(`SELECT * FROM "sales" WHERE ${filter.where} ORDER BY id`, filter.params)).rows);
            return JSON.parse(JSON.stringify(out));
        };
        const plain = await ask();
        assert.ok(plain[1].length > 0 && plain.at(-1).length > 0 && plain.at(-1).length < 49, 'the row rule keeps some rows and not all');
        const run = async (sql, params) => { const r = await world.engine.query(sql, params ?? []); return { rows: r.rows, changes: r.affectedRows ?? 0 }; };
        await toMonths(run, swapTableOf(SALES), 'sales', 'live', monthFieldOf(SALES));
        assert.equal((await world.engine.query(`SELECT relkind::text AS k FROM pg_class WHERE relname = 'sales'`, [])).rows[0].k, 'p');
        assert.deepEqual(await ask(), plain);
        const plan = (await world.engine.query(`EXPLAIN SELECT sum(amount) FROM "sales" WHERE sold_on >= DATE '2026-03-01' AND sold_on < DATE '2026-04-01'`, [])).rows.map((r) => Object.values(r)[0]).join('\n');
        assert.match(plan, /_202603/);
        assert.doesNotMatch(plan, /_202602|_202604/, 'a question about March reads March only');
    } finally {
        await world.close();
    }
});
