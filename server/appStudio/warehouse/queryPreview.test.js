/**
 * What the query editor reads beside the rows of a step, on the real Postgres app engine (PGlite):
 * how many rows each step leaves, the profile of the columns after a step (and what of it the AI
 * model may read), and the quarantine of the values a load could not store. All of it is the
 * owner's alone, capped by env values, and nothing is written by looking.
 *
 * Run: cd server && NODE_ENV=test node --require ./testUtils/registerFeatures.js --test appStudio/warehouse/queryPreview.test.js
 */

const test = require('node:test');
const assert = require('node:assert/strict');

process.env.NODE_ENV = 'test';
process.env.MASTER_ENCRYPTION_KEY ??= 'ci-master-encryption-key-for-tests-only!!';

const h = require('../../testUtils/routeHarness');
const { useWarehouseApp, withEnv, RAW } = require('./warehouseApp.testkit');
const { runLoadJob } = require('./loadRun.mts');
const { measureSteps, profileStep } = require('./queryPreview.mts');
const { profileForAi, profileStatements } = require('./columnProfile.mts');
const { listQuarantine } = require('./quarantine.mts');
const { warehouseQueryRouter } = require('../../routes/studioWarehouseQuery.mts');
const { rightOfRoute } = require('../buildRights.mts');

const OWNER = 'owner-wh';
const BUILDER = 'a-builder';
const MODEL_TABLE = {
    id: 'tbl_mod001', key: 'contacts', name: 'Contacts', layer: 'model', access: { default: 'role', roles: {}, rowFilters: {} },
    recipe: { steps: [{ from: RAW.id }], refresh: 'manual' },
    fields: RAW.fields.map((f) => ({ ...f, id: `${f.id}m` })),
};
const wh = useWarehouseApp(test);
const world = { model: null, on: true };
const deps = {
    getModel: async () => world.model,
    saveModel: async () => ({ ok: true }),
    availability: async () => (world.on ? { ok: true, tier: 'managed', consent: null } : { ok: false, code: 'warehouse_off', message: 'The warehouse is off here.', tier: 'managed', consent: null }),
    appEngine: async () => 'pg', serverEngine: () => 'pg',
    queue: { enqueue: async () => ({ jobId: '1', existing: false }), listRuns: async () => [] },
    rowCounts: async () => ({}),
    read: (app, sql, params) => wh.transaction(app, (run) => run(sql, params).then((r) => r.rows)),
    audit: async () => {},
};

/** Six source rows: three load; the three whose amount is no number are set aside by the load (quarantine). */
const SOURCE_ROWS = [
    { ext_id: 'k1', email: 'anna@example.test', amount: 4 }, { ext_id: 'k2', email: 'bram@example.test', amount: 5 }, { ext_id: 'k3', email: 'anna@example.test', amount: 6 },
    { ext_id: 'k4', email: 'cor@example.test', amount: 'abc' }, { ext_id: 'k5', email: 'dirk@example.test', amount: '12,x' }, { ext_id: 'k6', email: 'els@example.test', amount: 'zzz' },
];
const STEPS = [{ from: RAW.id }, { filter: { filters: [{ field: 'amount', op: 'gte', value: 5 }] } }, { derive: { twice: 'amount * 2', who: "coalesce(email, 'nobody')" } }];

test('(setup) a loaded raw table with three wrong amounts', async () => {
    await wh.open();
    await runLoadJob(wh.job('1'), wh.ctx(), wh.loadDeps(async () => ({ rows: SOURCE_ROWS, next: null })));
    world.model = { modelVersion: 2, roles: [], tables: [RAW, MODEL_TABLE], connectors: [] };
});

test('every step says how many rows it leaves, in one statement; a step that cannot run says why and the steps after it say nothing made up', async () => {
    const out = await measureSteps(wh.app, OWNER, { steps: STEPS }, deps);
    assert.deepEqual(out.steps.map((s) => [s.index, s.rows, s.capped, s.problem]), [[0, 3, false, null], [1, 2, false, null], [2, 2, false, null]]);
    const wrong = await measureSteps(wh.app, OWNER, { steps: [...STEPS, { derive: { more: 'nothing_here + 1' } }, { derive: { later: 'twice + 1' } }] }, deps);
    assert.equal(wrong.steps[3].rows, null);
    assert.match(wrong.steps[3].problem, /nothing_here/);
    assert.equal(wrong.steps[4].rows, null, 'the step after a wrong one is not counted either');
    assert.deepEqual(wrong.steps.slice(0, 3).map((s) => s.rows), [3, 2, 2], 'the steps before it are');
});

test('a count past STUDIO_QUERY_COUNT_ROWS says "capped", never a made-up number', async () => {
    const out = await withEnv({ STUDIO_QUERY_COUNT_ROWS: '2' }, () => measureSteps(wh.app, OWNER, { steps: STEPS }, deps));
    assert.deepEqual(out.steps.map((s) => [s.rows, s.capped]), [[2, true], [2, false], [2, false]]);
    assert.equal(out.cap, 2);
    const none = await withEnv({ STUDIO_QUERY_COUNT_ROWS: '0' }, () => measureSteps(wh.app, OWNER, { steps: STEPS }, deps));
    assert.deepEqual(none.steps.map((s) => s.rows), [3, 2, 2], '0 counts every row');
});

test('the measure is a count per step: the plan of the recipe has no node per step to read actual rows from', async () => {
    // This is why EXPLAIN (ANALYZE) is not the measure: Postgres inlines a step the next one reads once.
    const { compileRecipe } = require('../../core/dataEngine/queryCompilerRecipe.mts');
    const compiled = compileRecipe(world.model, { ...MODEL_TABLE, recipe: { steps: STEPS }, fields: [{ key: 'twice', type: 'number' }] }, { access: () => ({ where: '1=1', params: [] }) });
    const plan = await wh.query(`EXPLAIN (ANALYZE, FORMAT JSON) ${compiled.sql.replace(/\?/g, '4')}`);
    const text = JSON.stringify(plan);
    assert.ok(!/CTE Scan|"CTE Name"/.test(text), 'no node per step; a step read once is part of the plan of the one after it');
});

test('a profile: filled, empty, different, smallest, largest and the most frequent values per column; a profile of a prefix says so', async () => {
    const out = await profileStep(wh.app, OWNER, { steps: STEPS, upTo: 0 }, deps);
    assert.equal(out.rows, 3);
    assert.equal(out.truncated, false);
    const email = out.columns.find((c) => c.key === 'email');
    assert.deepEqual([email.filled, email.empty, email.distinct, email.min, email.max], [3, 0, 2, 'anna@example.test', 'bram@example.test']);
    assert.deepEqual(email.top[0], { value: 'anna@example.test', count: 2 }, 'the most frequent value first');
    const amount = out.columns.find((c) => c.key === 'amount');
    assert.deepEqual([amount.filled, amount.distinct, amount.min, amount.max, amount.empty], [3, 3, '4', '6', null], 'every loaded row has an amount');
    const cut = await withEnv({ STUDIO_QUERY_PROFILE_ROWS: '2' }, () => profileStep(wh.app, OWNER, { steps: STEPS, upTo: 0 }, deps));
    assert.deepEqual([cut.rows, cut.truncated, cut.cap], [2, true, 2], 'the first rows only, and it carries the label');
    const few = await withEnv({ STUDIO_QUERY_PROFILE_COLUMNS: '2' }, () => profileStep(wh.app, OWNER, { steps: STEPS, upTo: 0 }, deps));
    assert.deepEqual([few.columns.length, few.leftOut], [2, 1]);
    const wrong = await profileStep(wh.app, OWNER, { steps: [...STEPS, { derive: { more: 'nothing_here + 1' } }] }, deps);
    assert.deepEqual(wrong.columns, []);
    assert.match(wrong.errors.join(' '), /nothing_here/);
});

test('the owner sees the values of a personal column in its profile; what the AI model may read of it keeps the counts and nothing else, lineage included', async () => {
    const out = await profileStep(wh.app, OWNER, { steps: STEPS }, deps);
    const email = out.columns.find((c) => c.key === 'email');
    const who = out.columns.find((c) => c.key === 'who');
    assert.equal(email.personal, 'email');
    assert.equal(who.personal, 'subject', 'a column made from a personal one is personal (the kind of its lineage)');
    assert.ok(who.top.length && who.min, 'the owner reads it');
    assert.equal(out.columns.find((c) => c.key === 'twice').personal, null);
    const forAi = profileForAi(out);
    for (const key of ['email', 'who']) {
        const c = forAi.columns.find((x) => x.key === key);
        assert.deepEqual([c.min, c.max, c.top, c.withheld], [null, null, [], true], key);
        assert.equal(c.filled, out.columns.find((x) => x.key === key).filled, 'counts stay');
        assert.equal(c.distinct, out.columns.find((x) => x.key === key).distinct);
    }
    const twice = forAi.columns.find((c) => c.key === 'twice');
    assert.deepEqual([twice.min, twice.max], ['10', '12'], 'a column that is not personal is not masked');
    assert.ok(!JSON.stringify(forAi).includes('example.test'), 'no e-mail address in what the AI reads');
});

test('a profile reads nothing it was not asked and statements carry only names of the plan', () => {
    const base = { sql: 'SELECT 1', params: [] };
    const s = profileStatements(base, [{ key: 'a"; DROP TABLE x; --', type: 'text', reads: [], how: 'pass' }], { rows: 10, columns: 10 });
    assert.ok(s.counts.sql.includes('"a""; DROP TABLE x; --"'), 'a name is quoted, its quote doubled');
    assert.ok(!/DROP TABLE x(?!; --")/.test(s.counts.sql.replace('"a""; DROP TABLE x; --"', '')));
});

test('the quarantine lists the three wrong amounts as three rows, with the text that did not fit and why; owner only; capped', async () => {
    const out = await listQuarantine(wh.app, OWNER, { tableId: MODEL_TABLE.id }, deps);
    assert.equal(out.total, 3);
    assert.deepEqual(out.rows.map((r) => r.cell).sort(), ['12,x', 'abc', 'zzz']);
    assert.deepEqual([...new Set(out.rows.map((r) => [r.field, r.code, r.stepId].join()))], ['amount,not_number,']);
    assert.deepEqual(out.groups.map((g) => [g.table, g.field, g.count]), [['Contacts (raw)', 'amount', 3]]);
    assert.equal(out.keptDays, 14);
    const capped = await withEnv({ STUDIO_QUERY_QUARANTINE_ROWS: '2' }, () => listQuarantine(wh.app, OWNER, { tableId: MODEL_TABLE.id }, deps));
    assert.deepEqual([capped.rows.length, capped.total, capped.truncated], [2, 3, true], 'the list is capped, the count is not');
    await assert.rejects(listQuarantine(wh.app, BUILDER, { tableId: MODEL_TABLE.id }, deps), (e) => e.status === 403 && e.code === 'owner_only');
    await assert.rejects(listQuarantine(wh.app, OWNER, { tableId: 'tbl_nope' }, deps), (e) => e.status === 404);
});

test('the routes are the owner\'s: not in the builders\' table (owner_only for a builder), 404 for a stranger, refused while the warehouse is off', async () => {
    for (const [method, path] of [['POST', '/:id/warehouse/query/measure'], ['POST', '/:id/warehouse/query/profile'], ['POST', '/:id/warehouse/models/:tableId/quarantine']]) {
        assert.equal(rightOfRoute(method, path), null, `${method} ${path} is no route a builder holds a right to: the owner's`);
    }
    const router = warehouseQueryRouter({ gates: [], deps: { getApp: async (id) => (id === wh.app.id ? wh.app : null), service: require('./warehouseService.mts'), modelDeps: deps } });
    const api = h.serve('/api/studio-apps', router, { user: { id: OWNER, organizationId: 'org-wh', role: 'user' } });
    try {
        const call = (tail, body, user) => api.call('POST', `/api/studio-apps/${wh.app.id}/warehouse/${tail}`, { body, ...(user ? { user } : {}) });
        const measured = await call('query/measure', { steps: STEPS });
        assert.equal(measured.status, 200, JSON.stringify(measured.body));
        assert.deepEqual(measured.body.steps.map((s) => s.rows), [3, 2, 2]);
        assert.equal((await call('query/profile', { steps: STEPS, upTo: 1 })).body.columns.length, 3);
        assert.equal((await call(`models/${MODEL_TABLE.id}/quarantine`, {})).body.total, 3);
        const stranger = { id: 'someone-else', organizationId: 'org-wh', role: 'user' };
        for (const [tail, body] of [['query/measure', { steps: STEPS }], ['query/profile', { steps: STEPS }], [`models/${MODEL_TABLE.id}/quarantine`, {}]]) {
            assert.equal((await call(tail, body, stranger)).status, 404, tail);
        }
        assert.equal((await call('query/measure', { steps: [] })).status, 400, 'a body that is no list of steps never reaches the work');
        assert.equal((await call('query/measure', { steps: [{ from: RAW.id }], extra: 1 })).status, 400);
        world.on = false;
        const off = await call('query/measure', { steps: STEPS });
        assert.deepEqual([off.status, off.body.code], [409, 'warehouse_off']);
    } finally { world.on = true; await api.close(); }
});

test('the model tables, the map and the impact answer with the warehouse\'s off sentence while it is off', async () => {
    const { modelTablesView, modelGraphView, modelImpact } = require('./modelTables.mts');
    const reads = [() => modelTablesView(wh.app, deps), () => modelGraphView(wh.app, deps), () => modelImpact(wh.app, { tableId: MODEL_TABLE.id }, deps)];
    for (const read of reads) await read();
    world.on = false;
    try {
        for (const read of reads) await assert.rejects(read(), (e) => e.status === 409 && e.code === 'warehouse_off' && /off here/.test(e.message));
    } finally { world.on = true; }
});

test('a text a person types is data: a hostile filter value or name is bound or refused, and nothing is written by looking', async () => {
    const hostile = [{ from: RAW.id }, { filter: { filters: [{ field: 'email', op: 'eq', value: "x'); DROP TABLE contacts_raw; --" }] } }];
    const out = await measureSteps(wh.app, OWNER, { steps: hostile }, deps);
    assert.deepEqual(out.steps.map((s) => s.rows), [3, 0]);
    const named = await measureSteps(wh.app, OWNER, { steps: [{ from: RAW.id }, { filter: { filters: [{ field: 'email"; DROP TABLE contacts_raw; --', op: 'eq', value: 'a' }] } }] }, deps);
    assert.equal(named.steps[1].rows, null);
    assert.equal(Number((await wh.rows(`SELECT COUNT(*) AS n FROM "${RAW.key}"`))[0].n), 3, 'the raw table is still there');
});

test('join, group, union and dedupe are counted and profiled, also over a model table; a join on keys that repeat says why', async () => {
    const steps = [
        { from: MODEL_TABLE.id },
        { join: { table: RAW.id, on: [['ext_id', 'ext_id']], cardinality: 'n:1', fields: [] } },
        { union: { table: RAW.id } },
        { dedupe: { by: ['ext_id'], latest: 'amount' } },
        { group: { by: ['email'], aggregates: { total: 'sum(amount)', n: 'count()' } } },
    ];
    // The live model table as a save makes it, never refreshed yet: empty.
    await wh.transaction(wh.app, (run) => run('CREATE TABLE IF NOT EXISTS "contacts" AS SELECT "id", "created_at", "updated_at", CAST(NULL AS text) AS "created_by", "ext_id", "email", "amount" FROM "contacts_raw" WHERE false'));
    const out = await measureSteps(wh.app, OWNER, { steps }, deps);
    const [{ n, people }] = (await wh.transaction(wh.app, (run) => run('SELECT count(*)::int AS n, count(DISTINCT email)::int AS people FROM "contacts_raw" WHERE "_bf_deleted_at" IS NULL'))).rows;
    assert.ok(n > 0);
    assert.deepEqual(out.steps.map((s) => [s.rows, s.problem]), [[0, null], [0, null], [n, null], [n, null], [people, null]], 'the model table is empty until its refresh; the union brings the raw rows');
    const profile = await profileStep(wh.app, OWNER, { steps }, deps);
    assert.deepEqual(profile.errors, []);
    assert.deepEqual(profile.columns.map((col) => col.key).sort(), ['email', 'n', 'total']);
    // Two rows of the model table hold the same key: a join on it would count rows twice.
    await wh.transaction(wh.app, (run) => run('INSERT INTO "contacts" ("id", "ext_id", "email", "amount") VALUES (\'d1\', \'k9\', \'x@example.test\', 1), (\'d2\', \'k9\', \'y@example.test\', 2)'));
    const twice = await measureSteps(wh.app, OWNER, { steps: [{ from: RAW.id }, { join: { table: MODEL_TABLE.id, on: [['ext_id', 'ext_id']], cardinality: 'n:1', fields: [] } }, { derive: { x: '1' } }] }, deps);
    assert.match(twice.steps[1].problem ?? '', /unique there/, 'the join guard answers in words');
    assert.equal(twice.steps[2].rows, null, 'the steps after a stopped one are not counted');
    await assert.rejects(measureSteps(wh.app, BUILDER, { steps }, deps), (e) => e.code === 'owner_only', 'a recipe over a model table over raw data stays the owner\'s');
});

test('the raw table of a push or database source is the owner\'s alone like any raw table, and the inbox waiting behind it is no table a recipe can name', async () => {
    const real = world.model;
    const pushRaw = { ...RAW, id: 'tbl_pushraw', key: 'pushed_raw', name: 'Pushed (raw)' };
    const database = { id: 'conn_db', kind: 'database', name: 'Orders database', load: { target: 'tbl_pushraw', strategy: 'incremental', key: ['ext_id'] } };
    const push = { id: 'conn_push', kind: 'push', name: 'Pushed', load: { target: RAW.id, strategy: 'push', key: ['ext_id'], version: { field: 'amount', kind: 'number' } } };
    world.model = { ...real, tables: [...real.tables, pushRaw], connectors: [database, push] };
    try {
        for (const from of [RAW.id, pushRaw.id]) {
            await assert.rejects(measureSteps(wh.app, BUILDER, { steps: [{ from }] }, deps), (e) => e.code === 'owner_only', `a builder reads no rows of ${from}`);
            await assert.rejects(profileStep(wh.app, BUILDER, { steps: [{ from }] }, deps), (e) => e.code === 'owner_only');
        }
        // The hidden inbox is in no data model, so no step reads it, not even the owner's.
        const out = await measureSteps(wh.app, OWNER, { steps: [{ from: '_bf_inbox' }] }, deps);
        assert.equal(out.steps[0].rows, null);
        assert.ok(out.steps[0].problem, 'the step says the table is not there');
    } finally { world.model = real; }
});
