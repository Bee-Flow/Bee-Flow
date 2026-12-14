/**
 * A new column for a model table (recipeExprPropose.mts), on the real Postgres app engine (PGlite):
 * a formula found from examples by code, checked on the whole column in SQL, and one a person typed
 * checked the same way. The owner's alone, nothing saved, bounded by env values.
 *
 * Run: cd server && NODE_ENV=test node --require ./testUtils/registerFeatures.js --test appStudio/warehouse/recipeExprPropose.test.js
 */

const test = require('node:test');
const assert = require('node:assert/strict');

process.env.NODE_ENV = 'test';
process.env.MASTER_ENCRYPTION_KEY ??= 'ci-master-encryption-key-for-tests-only!!';

const { withEnv, SOURCE } = require('./warehouseApp.testkit');
const { PEOPLE, MODEL_TABLE, peopleApp } = require('./peopleModel.testkit');
const { runLoadJob } = require('./loadRun.mts');
const h = require('../../testUtils/routeHarness');
const { checkColumn, suggestColumn, plainSentence } = require('./recipeExprPropose.mts');
const { modelTablesView } = require('./modelTables.mts');
const { warehouseQueryRouter } = require('../../routes/studioWarehouseQuery.mts');
const { rightOfRoute } = require('../buildRights.mts');

const OWNER = 'owner-wh';
const wh = peopleApp(test);
const saved = [];
const world = { model: null };
const deps = {
    getModel: async () => world.model,
    saveModel: async (_app, model) => { saved.push(model); return { ok: true }; },
    availability: async () => ({ ok: true, tier: 'managed', consent: null }),
    appEngine: async () => 'pg', serverEngine: () => 'pg',
    queue: { enqueue: async () => ({ jobId: '1', existing: false }), listRuns: async () => [] },
    rowCounts: async () => ({}),
    read: (app, sql, params) => wh.transaction(app, (run) => run(sql, params).then((r) => r.rows)),
    audit: async () => {},
};
const ROWS = [
    ['Anna Jansen', 'Utrecht', 4], ['Bram Visser', 'Delft', 5], ['Cor Bakker', 'Utrecht', 6], ['Dirk Smit', 'Zwolle', 7], ['Els Mulder', null, 8],
].map(([full_name, city, amount], i) => ({ ext_id: `k${i + 1}`, full_name, city, amount }));
const STEPS = [{ from: PEOPLE.id }];
const ex = (full_name, output) => ({ values: { full_name }, output });
const LAST_NAMES = ROWS.slice(0, 5).map((r) => ex(r.full_name, r.full_name.split(' ')[1]));

test('(setup) a loaded raw table of five people', async () => {
    await wh.open();
    await runLoadJob(wh.job('1'), wh.ctx(), wh.loadDeps(async () => ({ rows: ROWS, next: null })));
    world.model = { modelVersion: 2, roles: [], tables: [PEOPLE, MODEL_TABLE], connectors: [SOURCE] };
});

test('a last name from a full name scores 5 of 5, counted over the whole column in SQL', async () => {
    const out = await suggestColumn(wh.app, OWNER, { tableId: MODEL_TABLE.id, steps: STEPS, name: 'last_name', examples: LAST_NAMES }, deps);
    const best = out.suggestions[0];
    assert.equal(best.ok, true);
    assert.deepEqual([best.matched, best.of], [5, 5]);
    assert.deepEqual(best.examples, { of: 5, confirmed: 5, wrong: 0, unknown: 0 }, 'every example is the result Postgres gives');
    assert.deepEqual([best.rows, best.filled, best.capped], [5, 5, false], 'the count covers every row of the step, not the examples');
    assert.deepEqual(best.step, { derive: { last_name: best.expr } });
    assert.match(best.expr, /full_name/);
    assert.ok(best.personal, 'a column made from a person\'s name carries the person kind of its input');
    assert.equal(out.cut, false);
});

test('a suggestion from fewer examples still counts every row: the formula decides over rows nobody typed', async () => {
    const out = await suggestColumn(wh.app, OWNER, { tableId: MODEL_TABLE.id, steps: STEPS, examples: [ex('Anna Jansen', 'Jansen'), ex('Bram Visser', 'Visser')] }, deps);
    const best = out.suggestions[0];
    assert.equal(best.name, 'new_column', 'a name is chosen that no column has');
    assert.equal(best.rows, 5);
    assert.equal(best.examples.confirmed, 2);
});

test('an example the formula does not give is counted as wrong, and one no row has as unknown', async () => {
    const out = await checkColumn(wh.app, OWNER, {
        tableId: MODEL_TABLE.id, steps: STEPS, name: 'last_name', expr: "split_part(full_name, ' ', 2)",
        examples: [ex('Anna Jansen', 'Jansen'), ex('Bram Visser', 'Visser, B.'), ex('Nobody Here', 'Here')],
    }, deps);
    assert.deepEqual(out.examples, { of: 3, confirmed: 1, wrong: 1, unknown: 1 });
    assert.deepEqual([out.rows, out.filled, out.empty], [5, 5, 0]);
});

test('a formula a person typed is judged the same way: the step\'s own check, then the counts', async () => {
    const good = await checkColumn(wh.app, OWNER, { tableId: MODEL_TABLE.id, steps: STEPS, name: 'twice', expr: 'amount * 2' }, deps);
    assert.deepEqual([good.ok, good.type, good.rows, good.filled, good.personal], [true, 'number', 5, 5, null]);
    const city = await checkColumn(wh.app, OWNER, { tableId: MODEL_TABLE.id, steps: STEPS, name: 'shout', expr: 'upper(city)' }, deps);
    assert.deepEqual([city.rows, city.filled, city.empty], [5, 4, 0], 'a row without a city has no value; counted, not made up');
    for (const [expr, name, message] of [
        ['nothing_here + 1', 'x', /nothing_here/], ['reverse(city)', 'x', /reverse/], ["split_part(city, 'a', 0)", 'x', /whole number from 1/],
        ['amount * 2', 'amount', /already a column/], ['1; DROP TABLE people_raw', 'x', /./], ["city + 'x'", 'x', /needs numbers/],
    ]) {
        const bad = await checkColumn(wh.app, OWNER, { tableId: MODEL_TABLE.id, steps: STEPS, name, expr }, deps);
        assert.equal(bad.ok, false, expr);
        assert.match(bad.errors.join(' '), message, expr);
        assert.ok(!bad.errors.join(' ').includes('table.recipe'), `a person reads the sentence, not the place in the recipe: ${bad.errors.join(' ')}`);
        assert.equal(bad.rows, null, 'nothing was counted');
    }
    assert.equal(Number((await wh.rows('SELECT COUNT(*) AS n FROM "people_raw"'))[0].n), 5, 'the raw table is untouched');
});

test('the count is capped by STUDIO_QUERY_COUNT_ROWS and says so; the examples by STUDIO_QUERY_EXAMPLES; the search by STUDIO_QUERY_SUGGEST_CANDIDATES', async () => {
    const cut = await withEnv({ STUDIO_QUERY_COUNT_ROWS: '2' }, () => checkColumn(wh.app, OWNER, { tableId: MODEL_TABLE.id, steps: STEPS, name: 'twice', expr: 'amount * 2' }, deps));
    assert.deepEqual([cut.rows, cut.capped, cut.cap], [2, true, 2]);
    const few = await withEnv({ STUDIO_QUERY_EXAMPLES: '2' }, () => checkColumn(wh.app, OWNER, { tableId: MODEL_TABLE.id, steps: STEPS, name: 'last_name', expr: "split_part(full_name, ' ', 2)", examples: LAST_NAMES }, deps));
    assert.equal(few.examples.of, 2);
    const small = await withEnv({ STUDIO_QUERY_SUGGEST_CANDIDATES: '30' }, () => suggestColumn(wh.app, OWNER, { tableId: MODEL_TABLE.id, steps: STEPS, examples: LAST_NAMES }, deps));
    assert.equal(small.cut, true);
    await assert.rejects(suggestColumn(wh.app, OWNER, { tableId: MODEL_TABLE.id, steps: STEPS, examples: [] }, deps), (e) => e.status === 422 && e.code === 'no_examples');
});

test('the owner\'s alone; the warehouse must be on; nothing is ever saved', async () => {
    for (const run of [
        () => checkColumn(wh.app, 'a-builder', { tableId: MODEL_TABLE.id, steps: STEPS, name: 'x', expr: 'amount' }, deps),
        () => suggestColumn(wh.app, 'a-builder', { tableId: MODEL_TABLE.id, steps: STEPS, examples: LAST_NAMES }, deps),
    ]) await assert.rejects(run(), (e) => e.status === 403 && e.code === 'owner_only');
    const off = { ...deps, availability: async () => ({ ok: false, code: 'warehouse_off', message: 'The warehouse is off here.', tier: 'managed', consent: null }) };
    await assert.rejects(checkColumn(wh.app, OWNER, { tableId: MODEL_TABLE.id, steps: STEPS, name: 'x', expr: 'amount' }, off), (e) => e.status === 409 && e.code === 'warehouse_off');
    assert.equal(saved.length, 0, 'a suggestion and a check write nothing');
});

test('the two routes are the owner\'s: no builder right, 404 for a stranger, a body that is no column is refused before the work', async () => {
    for (const path of ['/:id/warehouse/query/column-check', '/:id/warehouse/query/column-suggest']) assert.equal(rightOfRoute('POST', path), null, path);
    const router = warehouseQueryRouter({ gates: [], deps: { getApp: async (id) => (id === wh.app.id ? wh.app : null), service: require('./warehouseService.mts'), modelDeps: deps } });
    const api = h.serve('/api/studio-apps', router, { user: { id: OWNER, organizationId: 'org-wh', role: 'user' } });
    try {
        const call = (tail, body, user) => api.call('POST', `/api/studio-apps/${wh.app.id}/warehouse/query/${tail}`, { body, ...(user ? { user } : {}) });
        const suggested = await call('column-suggest', { tableId: MODEL_TABLE.id, steps: STEPS, name: 'last_name', examples: LAST_NAMES });
        assert.equal(suggested.status, 200, JSON.stringify(suggested.body));
        assert.deepEqual([suggested.body.suggestions[0].matched, suggested.body.suggestions[0].examples.confirmed], [5, 5]);
        const checked = await call('column-check', { tableId: MODEL_TABLE.id, steps: STEPS, name: 'twice', expr: 'amount * 2' });
        assert.deepEqual([checked.status, checked.body.ok, checked.body.rows], [200, true, 5]);
        const stranger = { id: 'someone-else', organizationId: 'org-wh', role: 'user' };
        assert.equal((await call('column-check', { steps: STEPS, name: 'twice', expr: 'amount * 2' }, stranger)).status, 404);
        assert.equal((await call('column-suggest', { steps: STEPS, examples: LAST_NAMES }, stranger)).status, 404);
        assert.equal((await call('column-check', { steps: STEPS, name: 'x' })).status, 400, 'no formula');
        assert.equal((await call('column-suggest', { steps: STEPS, examples: [] })).status, 400, 'no example');
        assert.equal((await call('column-check', { steps: STEPS, name: 'x', expr: 'amount', sql: 'SELECT 1' })).status, 400, 'a key the route does not read is refused');
    } finally { await api.close(); }
});

test('the table list says whether the assistant in the query editor is on, so the screen shows the box for words only then', async () => {
    assert.equal((await modelTablesView(wh.app, { ...deps, queryAi: async () => true })).queryAi, true);
    assert.equal((await modelTablesView(wh.app, { ...deps, queryAi: async () => false })).queryAi, false);
    const before = process.env.STUDIO_QUERY_AI_ENABLED;
    delete process.env.STUDIO_QUERY_AI_ENABLED;
    try { assert.equal((await modelTablesView(wh.app, deps)).queryAi, false, 'off at release'); } finally { if (before !== undefined) process.env.STUDIO_QUERY_AI_ENABLED = before; }
});

test('the check\'s sentences lose the place in the recipe and nothing else', () => {
    assert.equal(plainSentence('table.recipe.steps[2].derive "total": "x" is not a column at this step'), '"x" is not a column at this step');
    assert.equal(plainSentence('table.recipe.steps[1].derive: "amount" is already a column; a derived column has a new name'), '"amount" is already a column; a derived column has a new name');
    assert.equal(plainSentence('table.recipe.steps[1].filter: something'), 'table.recipe.steps[1].filter: something');
    assert.equal(plainSentence('the expression is empty'), 'the expression is empty');
});
