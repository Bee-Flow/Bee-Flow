/**
 * The assistant's recipe tools over the seven kinds of step and a model table that reads a model table
 * (recipeTools.mts, recipeReadGuard.mts), on PGlite: a personal column is never a join key, a group
 * key, a dedupe key or the thing a sum, smallest or largest is taken of, also through a chain of
 * model tables; a column can be proposed after a group; the owner-only rule holds through the chain;
 * a save that drops a field in use needs the person's word, which the model cannot give.
 *
 * Run: cd server && NODE_ENV=test node --require ./testUtils/registerFeatures.js --test appStudio/warehouse/recipeTools.chain.test.js
 */

const test = require('node:test');
const assert = require('node:assert/strict');

process.env.NODE_ENV = 'test';
process.env.MASTER_ENCRYPTION_KEY ??= 'ci-master-encryption-key-for-tests-only!!';

const { useWarehouseApp, SOURCE } = require('./warehouseApp.testkit');
const { PEOPLE, MODEL_TABLE, recipeToolKit } = require('./peopleModel.testkit');
const { runLoadJob } = require('./loadRun.mts');
const { previewRecipeTool, proposeColumnTool, setRecipeTool } = require('./recipeTools.mts');
const { checkColumn } = require('./recipeExprPropose.mts');
const { holdCall } = require('../../usecases/ai/appStudioBuilder/heldChanges.mts');

const OWNER = 'owner-wh';
const MARK = 'zzmark';
const CITIES = {
    id: 'tbl_raw002', key: 'places_raw', name: 'Places (raw)', layer: 'raw', access: { default: 'owner', roles: {}, rowFilters: {} },
    fields: [{ id: 'fld_pextid', key: 'ext_id', name: 'External id', type: 'text' }, { id: 'fld_prov01', key: 'province', name: 'Province', type: 'text' }],
};
const SOURCE2 = { id: 'src_places', name: 'Places', kind: 'rest', load: { target: CITIES.id, strategy: 'full', key: ['ext_id'] } };
// A second model table that reads the first: what a person's name is behind it, it still is.
const CHAINED = {
    id: 'tbl_mod002', key: 'people_again', name: 'People again', layer: 'model', access: { default: 'role', roles: {}, rowFilters: {} },
    recipe: { steps: [{ from: MODEL_TABLE.id }, { derive: { twice: 'amount * 2' } }], refresh: 'manual' },
    fields: [{ id: 'fc_ext', key: 'ext_id', type: 'text' }, { id: 'fc_name', key: 'full_name', type: 'text' }, { id: 'fc_city', key: 'city', type: 'text' }, { id: 'fc_amount', key: 'amount', type: 'number' }, { id: 'fc_twice', key: 'twice', type: 'number' }],
};
const wh = useWarehouseApp(test, { model: { modelVersion: 2, tables: [PEOPLE, CITIES, MODEL_TABLE, CHAINED], connectors: [SOURCE, SOURCE2] } });
const { log, world, draftOf, call } = recipeToolKit(wh, OWNER);
const FROM = [{ from: PEOPLE.id }];
const JOIN = { join: { table: CITIES.id, on: [['ext_id', 'ext_id']], cardinality: '1:1', fields: ['province'] } };
const columnOf = (out, key) => out.columns.find((x) => x.key === key);

test('(setup) thirty people, their provinces, and a model table that reads a model table', async () => {
    await wh.open();
    const people = Array.from({ length: 30 }, (_, i) => ({ ext_id: `k${i + 1}`, full_name: `Person${i + 1} ${MARK}name${i + 1}`, city: i % 2 ? 'Utrecht' : null, amount: i + 1 }));
    await runLoadJob(wh.job('1'), wh.ctx(), wh.loadDeps(async () => ({ rows: people, next: null })));
    await runLoadJob(wh.job('2', { tableId: CITIES.id, sourceId: SOURCE2.id }), wh.ctx(), wh.loadDeps(async () => ({ rows: people.map((p) => ({ ext_id: p.ext_id, province: `P${p.amount % 3}` })), next: null })));
    // What a refresh would have written into the two model tables, so a recipe can read them.
    const cols = 'id, created_at, updated_at, ext_id, full_name, city, amount';
    await wh.transaction(wh.app, async (run) => {
        await run(`INSERT INTO "people" (${cols}) SELECT ${cols} FROM "people_raw"`, []);
        await run(`INSERT INTO "people_again" (${cols}, twice) SELECT ${cols}, amount * 2 FROM "people_raw"`, []);
    });
    world.model = { modelVersion: 2, roles: [], tables: [PEOPLE, CITIES, MODEL_TABLE, CHAINED], connectors: [SOURCE, SOURCE2] };
});

test('a preview works for join, group, dedupe and union, and a model table as input; no personal value in any answer', async () => {
    const runs = {
        join: [...FROM, JOIN],
        group: [...FROM, { group: { by: ['ext_id'], aggregates: { total: 'sum(amount)', n: 'count(full_name)' } } }],
        dedupe: [...FROM, { dedupe: { by: ['ext_id'], latest: 'amount' } }],
        union: [...FROM, { union: { table: MODEL_TABLE.id } }],
        chain: [{ from: MODEL_TABLE.id }, { derive: { thrice: 'amount * 3' } }],
    };
    for (const [kind, steps] of Object.entries(runs)) {
        const out = await call(previewRecipeTool, { steps });
        assert.equal(out.error, undefined, `${kind}: ${JSON.stringify(out).slice(0, 300)}`);
        assert.equal(out.errors, undefined, kind);
        assert.ok(out.rows.length > 0, kind);
        assert.ok(!JSON.stringify(out).includes(MARK), `${kind}: no personal value`);
    }
    const saved = await call(previewRecipeTool, { tableId: CHAINED.id });
    assert.equal(saved.error, undefined);
    assert.ok(!JSON.stringify(saved).includes(MARK));
});

test('a personal column is no join key, group key, dedupe key or figure, also through a model table', async () => {
    const refused = {
        join: [...FROM, { join: { table: CITIES.id, on: [['full_name', 'ext_id']], cardinality: '1:1', fields: ['province'] } }],
        'group key': [...FROM, { group: { by: ['full_name'], aggregates: { n: 'count()' } } }],
        'smallest of': [...FROM, { group: { by: ['ext_id'], aggregates: { first: 'min(full_name)' } } }],
        dedupe: [...FROM, { dedupe: { by: ['full_name'], latest: 'amount' } }],
        'through a model table': [{ from: MODEL_TABLE.id }, { dedupe: { by: ['full_name'], latest: 'amount' } }],
        'through two model tables': [{ from: CHAINED.id }, { filter: { filters: [{ field: 'full_name', op: 'eq', value: 'x' }] } }],
    };
    for (const [kind, steps] of Object.entries(refused)) {
        const before = log.reads;
        const out = await call(previewRecipeTool, { steps });
        assert.equal(out.code, 'masked_column', kind);
        assert.equal(log.reads, before, `${kind}: nothing was read`);
    }
    const count = await call(previewRecipeTool, { steps: [...FROM, { group: { by: ['ext_id'], aggregates: { n: 'count(full_name)', c: 'countDistinct(full_name)' } } }] });
    assert.equal(count.code, undefined, 'a count says how many, never a value');
    const union = await call(previewRecipeTool, { steps: [...FROM, { union: { table: MODEL_TABLE.id } }] });
    assert.ok(columnOf(union, 'full_name').personal, 'a union keeps the column personal');
    assert.ok(union.rows.every((r) => !('full_name' in r)));
});

test('a column is proposed after a group step and over a model table as input; a personal one is refused behind a group', async () => {
    const steps = [...FROM, { group: { by: ['ext_id'], aggregates: { total: 'sum(amount)' } } }];
    const out = await call(proposeColumnTool, { steps, name: 'big', expr: 'total * 10' });
    assert.equal(out.error, undefined, JSON.stringify(out).slice(0, 300));
    assert.deepEqual([out.proposal.rows, out.proposal.filled, out.proposal.upTo], [30, 30, 1]);
    const chain = await call(proposeColumnTool, { tableId: CHAINED.id, name: 'big', expr: 'twice * 10' });
    assert.deepEqual([chain.proposal.rows, chain.proposal.filled], [30, 30]);
    const personal = await call(proposeColumnTool, { tableId: CHAINED.id, name: 'x', expr: "split_part(full_name, ' ', 1)" });
    assert.equal(personal.code, 'masked_column', 'personal through a model table');
    const behind = await call(proposeColumnTool, { steps: [...FROM, { group: { by: ['full_name'], aggregates: { n: 'count()' } } }], name: 'x', expr: 'n + 1' });
    assert.equal(behind.code, 'masked_column');
    const joined = await call(proposeColumnTool, { steps: [...FROM, JOIN], name: 'tag', expr: "concat(province, '-', ext_id)" });
    assert.equal(joined.error, undefined, JSON.stringify(joined).slice(0, 300));
    assert.equal(joined.proposal.filled, 30);
});

test('the owner-only rule holds through the chain for the column check', async () => {
    const md = { getModel: async () => world.model, availability: async () => ({ ok: true }), appEngine: async () => 'pg', serverEngine: () => 'pg', read: async () => [], audit: async () => {} };
    await assert.rejects(checkColumn(wh.app, 'a-builder', { tableId: CHAINED.id, steps: CHAINED.recipe.steps, name: 'x', expr: 'amount' }, md), (e) => e.status === 403 && e.code === 'owner_only');
});

test('text functions where the steps take a column name only: a sentence, not a failure', async () => {
    const agg = await call(previewRecipeTool, { steps: [...FROM, { group: { by: ['ext_id'], aggregates: { m: 'max(lower(ext_id))' } } }] });
    assert.match(agg.errors.join(' '), /aggregates/);
    const on = await call(previewRecipeTool, { steps: [...FROM, { join: { table: CITIES.id, on: [['lower(ext_id)', 'ext_id']], cardinality: '1:1', fields: ['province'] } }] });
    assert.match(on.errors.join(' '), /pair/);
    const early = await call(previewRecipeTool, { steps: [...FROM, { derive: { low: 'lower(ext_id)' } }, { group: { by: ['low'], aggregates: { n: 'count()' } } }] });
    assert.equal(early.errors, undefined, 'a text function in a derive step before the group does what it should');
    assert.equal(early.rows.length, 20);
});

test('a save that drops a field in use waits for the person: the tool answers the impact, the card carries it, only apply goes on', async () => {
    const args = { tableId: MODEL_TABLE.id, steps: FROM, keep: ['ext_id', 'full_name', 'city'] };
    log.persisted.length = 0;
    const answered = await call(setRecipeTool, args);
    assert.equal(answered.code, 'model_fields_in_use');
    assert.ok(Array.isArray(answered.impact) && answered.impact.some((i) => i.kind === 'model_table' && i.tableId === CHAINED.id), JSON.stringify(answered.impact));
    assert.match(answered._fixHint, /Only the user confirms/);
    assert.equal(log.persisted.length, 0, 'nothing was saved');
    const hold = holdCall('app_set_recipe', args, draftOf());
    assert.ok(hold.held && hold.card.prompt.includes('People again'), hold.card?.prompt);
    assert.equal(hold.held.args.confirm, true, 'the card\'s apply is the confirmation');
    assert.equal(holdCall('app_set_recipe', { tableId: MODEL_TABLE.id, steps: FROM }, draftOf()).held.args.confirm, undefined, 'no impact, no flag');
    const applied = await call(setRecipeTool, hold.held.args);
    assert.equal(applied.ok, true, JSON.stringify(applied));
    assert.equal(log.persisted.length, 1);
});
