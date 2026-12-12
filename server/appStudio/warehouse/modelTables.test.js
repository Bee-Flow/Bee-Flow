/**
 * The model table routes (routes/studioWarehouse.mts) and what they do (modelTables.mts,
 * modelAccess.mts), with the rows on the real Postgres app engine (PGlite): a model table with only
 * `from` made from a raw table, its first refresh queued, a preview of its steps, a new recipe, a
 * refresh by hand, the owner's access change after the confirmation; each audited, the owner's only,
 * and refused while the warehouse is off.
 *
 * Run: cd server && NODE_ENV=test node --require ./testUtils/registerFeatures.js --test appStudio/warehouse/modelTables.test.js
 */

const test = require('node:test');
const assert = require('node:assert/strict');

process.env.NODE_ENV = 'test';

const h = require('../../testUtils/routeHarness');
const { useWarehouseApp, RAW } = require('./warehouseApp.testkit');
const { runLoadJob } = require('./loadRun.mts');
const { warehouseRouter } = require('../../routes/studioWarehouse.mts');
const { validateDataModel } = require('../dataModel');
const { lockNewModelAccess, modelAccessRefusal } = require('./modelAccess.mts');

const OWNER = { id: 'owner-wh', organizationId: 'org-wh', role: 'user' };
const OTHER = { id: 'someone-else', organizationId: 'org-wh', role: 'user' };
const wh = useWarehouseApp(test);
const world = { model: null, on: true, audits: [], queued: [], saves: 0, runs: [], dropped: [] };

const modelDeps = {
    getModel: async () => world.model,
    saveModel: async (_app, next) => {
        const locked = lockNewModelAccess(world.model, next);
        const refusal = modelAccessRefusal(world.model, locked, null);
        if (refusal) return { ok: false, errors: [refusal.message] };
        const { errors } = validateDataModel(locked);
        if (errors.length) return { ok: false, errors };
        world.model = locked; world.saves++;
        return { ok: true };
    },
    availability: async () => (world.on ? { ok: true, tier: 'managed', consent: null } : { ok: false, code: 'warehouse_off', message: 'The warehouse is off here.', tier: 'managed', consent: null }),
    appEngine: async () => 'pg', serverEngine: () => 'pg',
    queue: {
        enqueue: async (j) => { world.queued.push(j); return { jobId: String(world.queued.length), existing: false }; },
        listRuns: async () => world.runs,
    },
    rowCounts: async () => ({}),
    read: (app, sql, params) => wh.transaction(app, (run) => run(sql, params).then((r) => r.rows)),
    dropHeld: async (_app, tableId) => { world.dropped.push(tableId); return true; },
    audit: async (event, target, userId, details) => { world.audits.push({ event, userId, details }); },
};
const accessDeps = {
    getModel: modelDeps.getModel,
    saveModel: async (_app, next, tableId) => {
        const refusal = modelAccessRefusal(world.model, next, tableId);
        if (refusal) return { ok: false, ...refusal };
        const { errors } = validateDataModel(next);
        if (errors.length) return { ok: false, errors };
        world.model = next;
        return { ok: true };
    },
    audit: modelDeps.audit,
};

let api;
const call = (method, tail, body, user = OWNER) => api.call(method, `/api/studio-apps/${wh.app.id}/warehouse/${tail}`, { body, user });

test('(setup) a loaded raw table and the routes', async () => {
    await wh.open();
    await runLoadJob(wh.job('1'), wh.ctx(), wh.loadDeps(wh.pagedSource(1, 6)));
    world.model = { modelVersion: 2, roles: [{ key: 'staff', name: 'Staff' }], tables: [RAW], connectors: [] };
    const router = warehouseRouter({ gates: [], deps: { getApp: async (id) => (id === wh.app.id ? wh.app : null), service: require('./warehouseService.mts'), modelDeps, accessDeps } });
    api = h.serve('/api/studio-apps', router, { user: OWNER });
});
test.after(() => (api ? api.close() : undefined));

test('a model table with only from: every field of the raw table, readable by the owner alone, queued for its first refresh', async () => {
    const made = await call('POST', 'models', { from: RAW.id, name: 'Contacts' });
    assert.equal(made.status, 201, JSON.stringify(made.body));
    const t = world.model.tables.find((x) => x.id === made.body.tableId);
    assert.deepEqual([t.layer, t.key, t.recipe.steps, t.recipe.refresh], ['model', 'contacts', [{ from: RAW.id }], 'after_upstream']);
    assert.deepEqual(t.fields.map((f) => f.key), RAW.fields.map((f) => f.key));
    assert.deepEqual(t.access, { default: 'role', roles: {}, rowFilters: {} });
    assert.deepEqual(world.queued.map((j) => [j.tableId, j.kind, j.trigger]), [[t.id, 'refresh', 'created']]);
    assert.deepEqual(world.audits.map((a) => a.event), ['studio_wh_model_created']);
    const list = await call('GET', 'models');
    assert.equal(list.status, 200);
    assert.deepEqual(list.body.tables.map((x) => [x.name, x.from.id, x.errors]), [['Contacts', RAW.id, []]]);
    assert.deepEqual(list.body.tables[0].columns.find((c) => c.key === 'email').reads, [{ table: RAW.id, field: 'email' }], 'lineage per column');
});

test('a model table is as fresh as its sources: a refresh that just ended is behind and late when the raw table it reads is', async () => {
    const t = world.model.tables.find((x) => x.layer === 'model');
    const saved = t.freshness;
    t.freshness = { warnAfterMinutes: 60, errorAfterMinutes: 120 };
    const endedAt = new Date().toISOString();
    const withLag = (lagSeconds) => { world.runs = [{ jobId: 'r1', kind: 'refresh', tableId: t.id, status: 'done', endedAt }, { jobId: 'l1', kind: 'load', tableId: RAW.id, status: 'done', truncated: false, lagSeconds, endedAt }]; };
    try {
        for (const [lag, expected] of [[60, 'fresh'], [90 * 60, 'behind'], [3 * 3600, 'late']]) {
            withLag(lag);
            assert.equal((await call('GET', 'models')).body.tables.find((x) => x.id === t.id).freshness, expected, `${lag} s behind`);
        }
    } finally { t.freshness = saved; world.runs = []; }
});

test('a preview shows the rows after a step, read as the owner; a wrong step shows why and no row', async () => {
    const steps = [{ from: RAW.id }, { filter: { filters: [{ field: 'amount', op: 'gte', value: 4 }] } }, { derive: { twice: 'amount * 2' } }];
    const after1 = await call('POST', 'models/preview', { steps, upTo: 1 });
    assert.equal(after1.status, 200, JSON.stringify(after1.body));
    assert.deepEqual(after1.body.rows.map((r) => Number(r.amount)).sort(), [4, 5]);
    assert.ok(!after1.body.columns.some((c) => c.key === 'twice'));
    const all = await call('POST', 'models/preview', { steps });
    assert.deepEqual(all.body.rows.map((r) => Number(r.twice)).sort(), [10, 8]);
    const bad = await call('POST', 'models/preview', { steps: [{ from: RAW.id }, { derive: { x: "pg_read_file('/etc/passwd')" } }] });
    assert.equal(bad.status, 200);
    assert.deepEqual(bad.body.rows, []);
    assert.match(bad.body.errors.join(' '), /pg_read_file/);
    assert.equal((await call('POST', 'models/preview', { steps: [{ from: 'pg_class' }] })).body.rows.length, 0);
});

test('a new recipe keeps the columns asked for and queues a refresh; a recipe that cannot run is refused', async () => {
    const t = world.model.tables.find((x) => x.layer === 'model');
    const ok = await call('POST', `models/${t.id}/recipe`, { steps: [{ from: RAW.id }, { derive: { twice: 'amount * 2' } }], keep: ['email', 'twice'] });
    assert.equal(ok.status, 200, JSON.stringify(ok.body));
    const saved = world.model.tables.find((x) => x.id === t.id);
    assert.deepEqual(saved.fields.map((f) => [f.key, f.type]), [['email', 'text'], ['twice', 'number']]);
    assert.equal(saved.fields[0].id, t.fields.find((f) => f.key === 'email').id, 'a kept field keeps its id');
    const later = await call('POST', `models/${t.id}/recipe`, { steps: [{ from: RAW.id }, { dedupe: { by: ['nope'] } }] });
    assert.equal(later.status, 422);
    assert.match(later.body.error || later.body.message || JSON.stringify(later.body), /nope/);
    const refresh = await call('POST', `models/${t.id}/refresh`, {});
    assert.equal(refresh.status, 202);
    assert.ok(world.audits.some((a) => a.event === 'studio_wh_model_recipe') && world.audits.some((a) => a.event === 'studio_wh_refresh_queued'));
});

test('the summary before publishing counts the rows of draft steps, read only; a published recipe queues the refresh that is not held', async () => {
    const t = world.model.tables.find((x) => x.layer === 'model');
    const saves = world.saves;
    const draft = [{ from: RAW.id }, { filter: { filters: [{ field: 'amount', op: 'gte', value: 4 }] } }];
    const counts = await call('POST', `models/${t.id}/compare`, { steps: draft });
    assert.equal(counts.status, 200, JSON.stringify(counts.body));
    // Never filled here: every row the draft gives is new.
    assert.deepEqual(counts.body, { rowsLive: 0, rowsNext: 2, changed: 0, added: 2, removed: 0, byGroup: false });
    assert.equal(world.saves, saves, 'nothing is saved by counting');
    assert.equal((await call('POST', `models/${t.id}/compare`, { steps: [{ from: RAW.id }, { dedupe: { by: ['nope'] } }] })).status, 422);
    const published = await call('POST', `models/${t.id}/recipe`, { steps: [{ from: RAW.id }, { derive: { twice: 'amount * 2' } }], keep: ['email', 'twice'], publish: true });
    assert.equal(published.status, 200, JSON.stringify(published.body));
    assert.equal(world.queued.at(-1).trigger, 'published');
    assert.deepEqual(world.audits.at(-1).details, { tableId: t.id, steps: 2, published: true });
});

test('the owner gives a role access only after confirming it, audited; any other save that changes it is refused', async () => {
    const t = world.model.tables.find((x) => x.layer === 'model');
    assert.equal((await call('POST', `models/${t.id}/access`, { roles: ['staff'] })).status, 400, 'no confirmation, no change');
    assert.equal((await call('POST', `models/${t.id}/access`, { roles: ['public'], confirmed: true })).status, 400, 'public visitors never');
    const given = await call('POST', `models/${t.id}/access`, { roles: ['staff'], rowFilters: { staff: 'record.email == viewer.email' }, fieldRead: { twice: [] }, confirmed: true });
    assert.equal(given.status, 200, JSON.stringify(given.body));
    const saved = world.model.tables.find((x) => x.id === t.id);
    assert.deepEqual(saved.access, { default: 'role', roles: { staff: { read: 'all' } }, rowFilters: { staff: 'record.email == viewer.email' } });
    assert.deepEqual(saved.fields.find((f) => f.key === 'twice').access, { read: [] });
    assert.deepEqual(world.audits.at(-1), { event: 'studio_wh_model_access', userId: OWNER.id, details: { tableId: t.id, roles: ['staff'], rowRules: 1, fields: ['twice'] } });
    // A save by any other path (the editor, a builder, the assistant, an import) that widens it.
    const widened = { ...world.model, tables: world.model.tables.map((x) => (x.id === t.id ? { ...x, access: { ...x.access, rowFilters: {} } } : x)) };
    const refused = await modelDeps.saveModel(wh.app, widened);
    assert.equal(refused.ok, false);
    assert.match(refused.errors[0], /changed in its panel/);
    // A new model table arrives with the owner alone, whatever access it came with.
    const smuggled = { ...world.model, tables: [...world.model.tables, { ...saved, id: 'tbl_mod777', key: 'smuggled' }] };
    assert.equal((await modelDeps.saveModel(wh.app, smuggled)).ok, true);
    assert.deepEqual(world.model.tables.find((x) => x.id === 'tbl_mod777').access, { default: 'role', roles: {}, rowFilters: {} });
});

test('the routes are the owner\'s; with the warehouse off they refuse with its reason', async () => {
    for (const [method, tail, body] of [['GET', 'models'], ['POST', 'models', { from: RAW.id }], ['POST', 'models/preview', { steps: [{ from: RAW.id }] }],
        ['POST', 'models/tbl_mod777/refresh', {}], ['POST', 'models/tbl_mod777/access', { roles: [], confirmed: true }], ['POST', 'models/tbl_mod777/recipe', { steps: [{ from: RAW.id }] }]]) {
        assert.equal((await call(method, tail, body, OTHER)).status, 404, `${method} ${tail}`);
    }
    world.on = false;
    try {
        const off = await call('POST', 'models', { from: RAW.id });
        assert.equal(off.status, 409);
        assert.equal(off.body.code, 'warehouse_off');
        assert.equal((await call('POST', 'models/tbl_mod777/refresh', {})).status, 409);
    } finally { world.on = true; }
});

test('steps that drop a field a screen shows are refused with what they break, until the owner confirms', async () => {
    const t = world.model.tables.find((x) => x.id !== 'tbl_mod777' && x.layer === 'model');
    wh.app.definition = { screens: [{ id: 'scr_people', name: 'People', sections: [{ id: 'sec1', children: [{ id: 'tbl1', type: 'table', props: { source: { kind: 'records', tableId: t.id }, columns: [{ field: 'twice' }] } }] }] }] };
    try {
        const impact = await call('POST', 'models/impact', { tableId: t.id, field: 'twice' });
        assert.equal(impact.status, 200, JSON.stringify(impact.body));
        assert.deepEqual(impact.body.impact, [{ kind: 'screen', screenId: 'scr_people', name: 'People' }]);
        const steps = [{ from: RAW.id }];
        const refused = await call('POST', `models/${t.id}/recipe`, { steps, keep: ['email'] });
        assert.equal(refused.status, 409);
        assert.equal(refused.body.code, 'model_fields_in_use');
        assert.deepEqual(refused.body.details.impact.map((i) => i.name), ['People']);
        const confirmed = await call('POST', `models/${t.id}/recipe`, { steps, keep: ['email', 'amount'], confirm: true });
        assert.equal(confirmed.status, 200, JSON.stringify(confirmed.body));
        const graph = await call('GET', 'graph');
        assert.equal(graph.status, 200);
        assert.ok(graph.body.edges.some((e) => e.from === RAW.id && e.to === t.id && e.kind === 'reads'));
        assert.deepEqual(graph.body.screens, [{ id: 'scr_people', name: 'People', tables: [t.id] }]);
    } finally { delete wh.app.definition; }
});

test('held rows wait for the owner: let through (a queued swap) or turned down, audited; nothing to decide answers 409', async () => {
    const t = world.model.tables.find((x) => x.id !== 'tbl_mod777' && x.layer === 'model');
    const none = await call('POST', `models/${t.id}/held`, { decision: 'approve' });
    assert.equal(none.status, 409);
    assert.equal(none.body.code, 'held_gone');
    await wh.transaction(wh.app, (run) => run('CREATE TABLE "_bf_next_' + t.id + '" ("id" TEXT)'));
    world.runs = [{ tableId: t.id, status: 'failed', errorCode: 'check_held', error: '1 check(s) failed', endedAt: new Date().toISOString() }];
    try {
        const view = await call('GET', 'models');
        assert.equal(view.body.tables.find((x) => x.id === t.id).held, true);
        world.runs.unshift({ tableId: t.id, status: 'queued', errorCode: null });
        assert.equal((await call('POST', `models/${t.id}/held`, { decision: 'approve' })).body.code, 'refresh_busy');
        world.runs.shift();
        const through = await call('POST', `models/${t.id}/held`, { decision: 'approve' });
        assert.equal(through.status, 200, JSON.stringify(through.body));
        assert.deepEqual(world.queued.at(-1).trigger, 'approved');
        const down = await call('POST', `models/${t.id}/held`, { decision: 'reject' });
        assert.equal(down.status, 200);
        assert.deepEqual(world.dropped, [t.id]);
        assert.deepEqual(world.audits.filter((a) => a.event === 'studio_wh_model_held').map((a) => a.details.decision), ['approve', 'reject']);
        assert.equal((await call('POST', `models/${t.id}/held`, { decision: 'maybe' })).status, 400);
        assert.equal((await call('POST', `models/${t.id}/held`, { decision: 'reject' }, OTHER)).status, 404);
    } finally { world.runs = []; }
});
