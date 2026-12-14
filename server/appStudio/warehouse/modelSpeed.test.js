/**
 * The indexes of a model table on the real Postgres app engine (PGlite): a refresh builds the
 * marked and declared indexes on the next table before the swap and they keep their names through
 * every swap; the Speed panel's read lists each index with its columns and reason, and answers
 * the owner alone (modelIndexes.mts, shadowSwap.mts, modelSpeed.mts, routes/studioWarehouseSpeed.mts).
 * A question asked slowly and often is learned and its index built at the next refresh; one that did
 * not help is left alone for good; the owner pins, removes or dismisses; the assistant reads and
 * proposes (questionLog.mts, speedLearn.mts, refreshRun.mts, speedChange.mts, speedTools.mts).
 *
 * Run: cd server && NODE_ENV=test node --require ./testUtils/registerFeatures.js --test appStudio/warehouse/modelSpeed.test.js
 */

const test = require('node:test');
const assert = require('node:assert/strict');

process.env.NODE_ENV = 'test';

const h = require('../../testUtils/routeHarness');
const { useWarehouseApp, RAW, SOURCE } = require('./warehouseApp.testkit');
const { runLoadJob } = require('./loadRun.mts');
const { runRefreshJob } = require('./refreshRun.mts');
const { modelSpeedView } = require('./modelSpeed.mts');
const { warehouseSpeedRouter } = require('../../routes/studioWarehouseSpeed.mts');
const { tableIndexName } = require('../../core/dataEngine/dataModel/linkedFields');
const { pgliteDb } = require('../../testUtils/pgliteDb');
const { makeQuestionLogStore, QUESTION_LOG_DDL } = require('../../stores/studioAppData/questionLog.mts');
const { recordQuestion, flushQuestionLog, setQuestionLogStore } = require('./questionLog.mts');
const { shapeHash } = require('./questionShape.mts');
const { learnOnce, learnLimits, learnedIndexesOf, learnedIndexName, columnStatsWith } = require('./speedLearn.mts');

const MODEL_TABLE = {
    id: 'tbl_mod001', key: 'contacts', name: 'Contacts', layer: 'model',
    access: { default: 'role', roles: {}, rowFilters: {} },
    recipe: { steps: [{ from: RAW.id }], refresh: 'after_upstream' },
    keys: [['email']],
    fields: [
        { id: 'fm_email', key: 'email', name: 'E-mail', type: 'text', indexed: true },
        { id: 'fm_amount', key: 'amount', name: 'Amount', type: 'number', indexed: true, indexReason: 'measure_date' },
        { id: 'fm_extid', key: 'ext_id', name: 'External id', type: 'text' },
    ],
    indexes: [{ fields: ['amount', 'email'] }],
};
const MEASURE = { id: 'msr_aaaa01', key: 'by_amount', name: 'Contacts over time', table: 'contacts', agg: { fn: 'count' }, dateField: 'amount' };
const MODEL = { modelVersion: 2, tables: [RAW, MODEL_TABLE], connectors: [SOURCE], measures: [MEASURE] };
const wh = useWarehouseApp(test, { model: MODEL });

// The question log lives in the core database: its own PGlite here, with the apps the tests open.
const core = pgliteDb();
const store = makeQuestionLogStore(core.db);
test.before(async () => {
    await core.pg.exec('CREATE TABLE studio_apps (id TEXT PRIMARY KEY)');
    for (const sql of QUESTION_LOG_DDL) await core.pg.exec(sql);
});
test.after(async () => { setQuestionLogStore(undefined); await core.pg.close(); });
const openApp = async () => {
    const app = await wh.open();
    await core.db.query('INSERT INTO studio_apps (id) VALUES ($1)', [app.id]);
    return app;
};

const EMAIL_IX = tableIndexName(MODEL_TABLE.id, ['fm_email']);
const AMOUNT_IX = tableIndexName(MODEL_TABLE.id, ['fm_amount']);
const PAIR_IX = tableIndexName(MODEL_TABLE.id, ['fm_amount', 'fm_email']);

function refreshDeps() {
    return {
        getApp: async () => wh.app, getModel: async () => MODEL,
        transaction: (app, fn) => wh.transaction(app, fn),
        setCount: async (_app, key, n) => { wh.counts.set(key, n); },
        bumpVersion: async () => {}, wait: async () => {},
    };
}
const refreshJob = (id) => ({ ...wh.job(id), kind: 'refresh', tableId: MODEL_TABLE.id, sourceId: null });
const indexesOf = async (table) => (await wh.query(`SELECT indexname, indexdef FROM pg_indexes WHERE schemaname = current_schema() AND tablename = '${table}' ORDER BY indexname`));

const modelDeps = () => ({
    getModel: async () => MODEL,
    availability: async () => ({ ok: true, tier: 'managed', consent: null }),
    appEngine: async () => 'pg', serverEngine: () => 'pg',
    rowCounts: async () => Object.fromEntries(wh.counts),
    read: (app, sql, params) => wh.transaction(app, (run) => run(sql, params).then((r) => r.rows)),
});

test('a refresh builds the marked and declared indexes on the next table, and they survive every swap', async () => {
    await openApp();
    await runLoadJob(wh.job('1'), wh.ctx(), wh.loadDeps(wh.pagedSource(1, 5)));
    for (const id of ['50', '51']) {
        const answer = await runRefreshJob(refreshJob(id), wh.ctx(), refreshDeps());
        assert.equal(answer.status, 'done', JSON.stringify(answer));
        const live = await indexesOf('contacts');
        const names = live.map((r) => r.indexname);
        for (const name of [EMAIL_IX, AMOUNT_IX, PAIR_IX]) assert.ok(names.includes(name), `${name} is on the live table after refresh ${id}: ${names.join(', ')}`);
        assert.ok(!names.some((n) => n.endsWith('_next')), `no index keeps its name of the next table: ${names.join(', ')}`);
        assert.match(live.find((r) => r.indexname === PAIR_IX).indexdef, /\(amount, email\)/);
        assert.ok(!(await wh.schemaTables()).includes(`_bf_next_${MODEL_TABLE.id}`), 'the next table became the live one');
    }
    assert.equal((await wh.query('SELECT count(*)::int AS n FROM "contacts"'))[0].n, 5);
});

test('the Speed read lists every index with its columns and reason, and the ones in the database with their size', async () => {
    const view = await modelSpeedView(wh.app, MODEL_TABLE.id, modelDeps(), { store });
    assert.equal(view.rows, 5);
    const byName = new Map(view.indexes.map((ix) => [ix.name, ix]));
    assert.deepEqual(view.indexes.map((ix) => ix.reason), ['row_id', 'key', 'person', 'person', 'measure_date', 'list']);
    assert.deepEqual(byName.get(EMAIL_IX).columns, [{ key: 'email', name: 'E-mail' }]);
    assert.deepEqual(byName.get(AMOUNT_IX).measures, ['Contacts over time']);
    assert.deepEqual(byName.get(PAIR_IX).columns.map((c) => c.key), ['amount', 'email']);
    assert.ok(view.indexes.every((ix) => ix.built === true && ix.bytes > 0), JSON.stringify(view.indexes));
    await assert.rejects(modelSpeedView(wh.app, 'tbl_nope', modelDeps(), { store }), /no model table with that id/);
});

test('the Speed route answers the owner, and the app\'s 404 to a person of another organisation', async () => {
    const OWNER = { id: wh.app.userId, organizationId: 'org-wh', role: 'user' };
    const STRANGER = { id: 'stranger', organizationId: 'org-other', role: 'user' };
    const router = warehouseSpeedRouter({ gates: [], deps: { getApp: async (id) => (id === wh.app.id ? wh.app : null), modelDeps: modelDeps(), speedStore: store } });
    const api = h.serve('/api/studio-apps', router, { user: OWNER });
    try {
        const path = `/api/studio-apps/${wh.app.id}/warehouse/models/${MODEL_TABLE.id}/speed`;
        const mine = await api.call('GET', path);
        assert.equal(mine.status, 200, mine.text);
        assert.deepEqual(mine.body.indexes.map((ix) => ix.reason), ['row_id', 'key', 'person', 'person', 'measure_date', 'list']);
        const theirs = await api.call('GET', path, { user: STRANGER });
        assert.equal(theirs.status, 404);
        assert.equal(JSON.stringify(theirs.body).includes('indexes'), false);
    } finally {
        api.close();
    }
});

// ── Learned indexes: the question log, the learning pass, the next refresh, the panel and its route ──

const ID_SHAPE = { v: 1, kind: 'list', table: MODEL_TABLE.id, filters: [{ col: 'ext_id', op: 'eq' }], group: [], sort: [], join: [] };
const RARE_SHAPE = { v: 1, kind: 'aggregate', table: MODEL_TABLE.id, filters: [{ col: 'email', op: 'other' }], group: [], sort: [], join: [] };
// The test table is small: the learning rules for rows and distinct values are lowered for it.
const LIMITS = { ...learnLimits(), minRows: 0, minDistinct: 1 };
const LEARNED_IX = learnedIndexName(MODEL_TABLE.id, { columns: ['ext_id'] });

const learnDeps = () => ({
    store, getApp: async () => wh.app, getModel: async () => MODEL,
    rowCounts: async () => Object.fromEntries(wh.counts),
    read: (app, sql, params) => modelDeps().read(app, sql, params),
});
const learnedRefreshDeps = () => ({ ...refreshDeps(), learnedIndexes: (app, tableId) => learnedIndexesOf(app.id, tableId, store) });
const decisionOf = async (shape) => (await store.decisionsOf(wh.app.id, MODEL_TABLE.id)).find((d) => d.shapeHash === (typeof shape === 'string' ? shape : shapeHash(shape)));

async function ask(shape, times, ms) {
    for (let i = 0; i < times; i++) recordQuestion({ appId: wh.app.id, orgId: wh.app.organizationId, shape, ms, cached: false, stopped: false });
    await flushQuestionLog();
}

test('a question asked slowly and often is learned, and the next refresh builds its index on the live table', async () => {
    setQuestionLogStore(store);
    await openApp();
    await runLoadJob(wh.job('1'), wh.ctx(), wh.loadDeps(wh.pagedSource(1, 60)));
    assert.equal((await runRefreshJob(refreshJob('60'), wh.ctx(), learnedRefreshDeps())).status, 'done');
    await wh.transaction(wh.app, (run) => run('ANALYZE "contacts"'));
    // The statistics read the range of a date column only: no value of a text column comes out of them.
    const stats = await columnStatsWith((sql, params) => modelDeps().read(wh.app, sql, params), 'contacts', 60);
    assert.ok(stats.get('email').distinct > 0, 'its distinct values are counted');
    assert.deepEqual([stats.get('email').low, stats.get('email').high], [undefined, undefined]);

    await ask(ID_SHAPE, 4, 3000);
    await ask(RARE_SHAPE, 1, 2500);
    assert.equal(await learnOnce(learnDeps(), LIMITS), 2);
    const learned = await decisionOf(ID_SHAPE);
    assert.equal(learned.decision, 'learned', JSON.stringify(learned));
    assert.equal(learned.reason, 'slow_frequent');
    assert.deepEqual(learned.index, { columns: ['ext_id'] });
    assert.equal(learned.p50Before, 3000);
    assert.equal((await decisionOf(RARE_SHAPE)).reason, 'rare');
    assert.ok(!(await indexesOf('contacts')).some((r) => r.indexname === LEARNED_IX), 'a learned index waits for the next refresh');

    assert.equal((await runRefreshJob(refreshJob('61'), wh.ctx(), learnedRefreshDeps())).status, 'done');
    const live = await indexesOf('contacts');
    const ix = live.find((r) => r.indexname === LEARNED_IX);
    assert.ok(ix, `the learned index is on the live table: ${live.map((r) => r.indexname).join(', ')}`);
    assert.match(ix.indexdef, /\(ext_id\)/);

    // The next pass sees it built, and starts timing its question afresh.
    await learnOnce(learnDeps(), LIMITS);
    assert.ok((await decisionOf(ID_SHAPE)).builtAt, 'the build is recorded');
    const shape = (await store.shapesOf(wh.app.id, MODEL_TABLE.id)).find((x) => x.shapeHash === shapeHash(ID_SHAPE));
    assert.equal(shape.timed, 0);
    assert.equal(shape.asked, 4);
});

test('the Speed read shows the learned index, the slow questions and what was left alone, with the reason', async () => {
    await ask(ID_SHAPE, 1, 3000);
    const view = await modelSpeedView(wh.app, MODEL_TABLE.id, modelDeps(), { store });
    const ix = view.indexes.find((x) => x.name === LEARNED_IX);
    assert.equal(ix.reason, 'learned');
    assert.equal(ix.built, true);
    assert.deepEqual(ix.columns, [{ key: 'ext_id', name: 'External id' }]);
    assert.equal(view.indexes.at(-1).reason, 'list', 'the list index stays last');
    assert.equal(view.budget.targetMs, 1000);
    const slow = view.slow.find((x) => x.shape === shapeHash(ID_SHAPE));
    assert.equal(slow.asked, 5);
    assert.equal(slow.decision.decision, 'learned');
    assert.deepEqual(slow.question.filters, [{ col: { key: 'ext_id', name: 'External id' }, op: 'eq' }]);
    assert.deepEqual(view.leftAlone.map((d) => d.reason), ['rare']);
    // The build started the learned question's timing afresh: its slow count with it.
    assert.deepEqual(view.questions, { asked: 6, cached: 0, slow: 2 });
});

test('a learned index that does not make its question twice as fast is left alone, and never learned again', async () => {
    await ask(ID_SHAPE, 2, 2900);
    await learnOnce(learnDeps(), LIMITS);
    const d = await decisionOf(ID_SHAPE);
    assert.equal(d.decision, 'left');
    assert.equal(d.reason, 'no_gain');
    assert.equal(d.p50After, 2900);
    await ask(ID_SHAPE, 3, 2900);
    await learnOnce(learnDeps(), LIMITS);
    assert.equal((await decisionOf(ID_SHAPE)).reason, 'no_gain');
    assert.deepEqual(await learnedIndexesOf(wh.app.id, MODEL_TABLE.id, store), [], 'the next refresh builds it no more');
});

test('a learned index over some of the rows is built with its condition', async () => {
    const index = { columns: ['ext_id'], where: { col: 'email', op: 'notnull' } };
    await store.putDecision({
        appId: wh.app.id, orgId: wh.app.organizationId, tableId: MODEL_TABLE.id, shapeHash: 'sh_partial', decision: 'learned', reason: 'slow_frequent',
        detail: {}, index, decidedBy: 'product', p50Before: 2000,
    });
    try {
        assert.equal((await runRefreshJob(refreshJob('62'), wh.ctx(), learnedRefreshDeps())).status, 'done');
        const ix = (await indexesOf('contacts')).find((r) => r.indexname === learnedIndexName(MODEL_TABLE.id, index));
        assert.ok(ix, 'the partial index is on the live table, by the name the panel gives it');
        assert.match(ix.indexdef, /\(ext_id\) WHERE \(email IS NOT NULL\)/);
        const view = await modelSpeedView(wh.app, MODEL_TABLE.id, modelDeps(), { store });
        assert.equal(view.indexes.find((x) => x.name === ix.indexname)?.built, true, 'the panel finds it built');
    } finally {
        await store.dropDecision(wh.app.id, MODEL_TABLE.id, 'sh_partial');
    }
});

test('the Speed change route pins, removes and dismisses for the owner, and is the app\'s 404 to a person of another organisation', async () => {
    const put = (shape, decision, columns) => store.putDecision({
        appId: wh.app.id, orgId: wh.app.organizationId, tableId: MODEL_TABLE.id, shapeHash: shape, decision, reason: decision === 'learned' ? 'slow_frequent' : 'large_table',
        detail: {}, index: { columns }, decidedBy: 'product', p50Before: 2000,
    });
    await put('sh_learned', 'learned', ['email', 'ext_id']);
    await put('sh_pin', 'proposed', ['ext_id', 'amount']);
    await put('sh_dismiss', 'proposed', ['amount', 'ext_id']);
    const saved = [];
    const audits = [];
    const deps = { ...modelDeps(), saveModel: async (_app, m) => { saved.push(m); return { ok: true }; }, audit: async (...a) => { audits.push(a); } };
    const OWNER = { id: wh.app.userId, organizationId: 'org-wh', role: 'user' };
    const STRANGER = { id: 'stranger', organizationId: 'org-other', role: 'user' };
    const router = warehouseSpeedRouter({ gates: [], deps: { getApp: async (id) => (id === wh.app.id ? wh.app : null), modelDeps: deps, speedStore: store } });
    const api = h.serve('/api/studio-apps', router, { user: OWNER });
    const path = `/api/studio-apps/${wh.app.id}/warehouse/models/${MODEL_TABLE.id}/speed`;
    const tableOf = (m) => m.tables.find((x) => x.id === MODEL_TABLE.id);
    try {
        const theirs = await api.call('POST', path, { user: STRANGER, body: { action: 'dismiss', shape: 'sh_dismiss' } });
        assert.equal(theirs.status, 404);
        assert.equal((await decisionOf('sh_dismiss')).decision, 'proposed', 'nothing changed for the stranger');

        const pinned = await api.call('POST', path, { body: { action: 'pin', shape: 'sh_pin' } });
        assert.equal(pinned.status, 200, pinned.text);
        assert.deepEqual(tableOf(saved[0]).indexes, [{ fields: ['amount', 'email'] }, { fields: ['ext_id', 'amount'] }]);
        assert.equal((await decisionOf('sh_pin')).decision, 'pinned');
        assert.equal((await decisionOf('sh_pin')).decidedBy, 'person');

        const learnedName = learnedIndexName(MODEL_TABLE.id, { columns: ['email', 'ext_id'] });
        assert.equal((await api.call('POST', path, { body: { action: 'remove', index: learnedName } })).status, 200);
        assert.equal((await decisionOf('sh_learned')).decision, 'removed', 'a removed learned index is not learned again');

        assert.equal((await api.call('POST', path, { body: { action: 'dismiss', shape: 'sh_dismiss' } })).status, 200);
        assert.equal((await decisionOf('sh_dismiss')).decision, 'dismissed');
        const view = (await api.call('GET', path)).body;
        assert.deepEqual(view.dismissed.map((d) => d.shape), ['sh_dismiss'], 'a dismissed proposal has its own list');
        assert.equal(view.leftAlone.some((d) => d.shape === 'sh_dismiss'), false, 'and is not also counted as left alone');

        const kept = await api.call('POST', path, { body: { action: 'remove', index: AMOUNT_IX } });
        assert.equal(kept.status, 422);
        const removed = await api.call('POST', path, { body: { action: 'remove', index: PAIR_IX } });
        assert.equal(removed.status, 200, removed.text);
        assert.deepEqual(tableOf(saved[1]).indexes, []);
        assert.equal((await api.call('POST', path, { body: { action: 'pin', shape: 'sh_none' } })).status, 404);
        assert.equal(audits.length, 4);
        assert.equal(audits[0][0], 'studio_wh_model_speed');
    } finally {
        api.close();
    }
});

test('the assistant reads the speed in a few words and proposes an index that waits in the panel; a builder\'s turn is refused', async () => {
    const { speedTool, proposeSpeedTool } = require('./speedTools.mts');
    const draft = { appId: wh.app.id, userId: wh.app.userId, orgId: wh.app.organizationId, dataModel: MODEL };
    const tools = { availability: async () => ({ ok: true }), audit: async () => {} };
    const sd = { store: () => store, modelDeps: () => modelDeps() };
    const read = await speedTool(draft, { tableId: MODEL_TABLE.id }, tools, sd);
    assert.equal(read.targetMs, 1000);
    assert.ok(read.indexes.includes('E-mail (person)'), JSON.stringify(read.indexes));
    assert.ok(read.leftAlone.includes('left (no_gain) External id'), JSON.stringify(read.leftAlone));
    assert.ok(JSON.stringify(read).length < 4000, 'a compact answer');

    const proposed = await proposeSpeedTool(draft, { tableId: MODEL_TABLE.id, columns: ['email', 'ext_id'], why: 'lists filtered by e-mail' }, tools, sd);
    assert.match(proposed.proposal, /^ai_/);
    const d = await decisionOf(proposed.proposal);
    assert.deepEqual([d.decision, d.reason, d.decidedBy], ['proposed', 'assistant', 'assistant']);
    assert.match((await proposeSpeedTool(draft, { tableId: MODEL_TABLE.id, columns: ['nope'] }, tools, sd)).error, /no column/);
    assert.match((await proposeSpeedTool(draft, { tableId: 'tbl_nope', columns: ['email'] }, tools, sd)).error, /no model table/);
    const builder = await proposeSpeedTool({ ...draft, actorId: 'someone-else' }, { tableId: MODEL_TABLE.id, columns: ['email'] }, tools, sd);
    assert.ok(builder.error, 'only the owner proposes');

    // A summary table as a proposal: the same store, waiting in the panel, nothing made.
    const summary = await proposeSpeedTool(draft, { tableId: MODEL_TABLE.id, summary: { by: ['email'] }, why: 'totals per e-mail' }, tools, sd);
    assert.match(summary.proposal, /^ai_sm_/, JSON.stringify(summary));
    assert.deepEqual(summary.summary, { by: ['email'], date: null });
    const ds = await decisionOf(summary.proposal);
    assert.deepEqual([ds.decision, ds.reason, ds.index, ds.detail.summary, ds.detail.why], ['proposed', 'assistant', null, { by: ['email'], date: null }, 'totals per e-mail']);
    assert.match((await proposeSpeedTool(draft, { tableId: MODEL_TABLE.id, summary: { by: ['nope'] } }, tools, sd)).error, /no column/);
    assert.match((await proposeSpeedTool(draft, { tableId: MODEL_TABLE.id, summary: { by: [] } }, tools, sd)).error, /needs a column/);
});
