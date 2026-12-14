/**
 * Which recipes a refresh may update in parts (recipeIncremental.mts): rows of their own, a join to a
 * raw table read whole, one key step (group, table of things, dedupe) qualify; a union, a join that
 * adds rows, a join to a model table, two key steps, an unpivot beside a key step and a start from a
 * model table do not, each with its reason. The key of a source row is the id its key step gives.
 *
 * Run: cd server && node --test core/dataEngine/recipeIncremental.test.js
 */

const test = require('node:test');
const assert = require('node:assert');

const { incrementalPlan, compilePartKeys } = require('./recipeIncremental.mts');

const ACCESS = { default: 'owner', roles: {}, rowFilters: {} };
const raw = (id, key, fields) => ({ id, key, name: key, layer: 'raw', access: ACCESS, fields: fields.map(([k, type]) => ({ id: `f_${id}_${k}`, key: k, type })) });
const ORDERS = raw('tbl_ord001', 'orders_raw', [['customer', 'text'], ['region', 'text'], ['amount', 'number'], ['jan', 'number'], ['feb', 'number']]);
const OTHER = raw('tbl_ord002', 'orders2_raw', [['customer', 'text'], ['region', 'text'], ['amount', 'number'], ['jan', 'number'], ['feb', 'number']]);
const REGIONS = raw('tbl_reg001', 'regions_raw', [['code', 'text'], ['label', 'text']]);
const MODEL_REGIONS = { id: 'tbl_mreg01', key: 'regions', name: 'Regions', layer: 'model', access: ACCESS, recipe: { steps: [{ from: REGIONS.id }] }, fields: [{ id: 'f_mc', key: 'code', type: 'text' }, { id: 'f_ml', key: 'label', type: 'text' }] };

const tableWith = (steps, fields, from = ORDERS.id) => ({
    id: 'tbl_t00001', key: 't', name: 't', layer: 'model', access: ACCESS,
    recipe: { steps: [{ from }, ...steps] },
    fields: fields.map((k) => ({ id: `fm_${k}`, key: k, type: ['amount', 'total', 'n', 'value'].includes(k) ? 'number' : 'text' })),
});
const MODEL = (t) => ({ modelVersion: 2, tables: [ORDERS, OTHER, REGIONS, MODEL_REGIONS, t] });
const plan = (steps, fields, from) => { const t = tableWith(steps, fields, from); return incrementalPlan(MODEL(t), t); };

const JOIN = { join: { table: REGIONS.id, on: [['region', 'code']], cardinality: 'n:1', fields: ['label'] } };
const GROUP = { group: { by: ['region'], aggregates: { total: 'sum(amount)' } } };

test('rows of their own qualify, a join to a raw table read whole too; the joined table is named', () => {
    const p = plan([{ filter: { filters: [{ field: 'amount', op: 'gt', value: 0 }] } }, { derive: { twice: 'amount * 2' } }, JOIN, { rename: { label: 'region_name' } }, { sort: [{ column: 'amount' }] }],
        ['customer', 'amount', 'region_name']);
    assert.deepEqual(p, { ok: true, from: { id: ORDERS.id, key: 'orders_raw' }, joined: [REGIONS.id], part: null, splitIds: false });
    assert.deepEqual(plan([{ join: { ...JOIN.join, rows: 'matched' } }], ['customer', 'label']).ok, true);
    assert.deepEqual(plan([{ join: { ...JOIN.join, rows: 'unmatched' } }], ['customer', 'label']).ok, true);
});

test('one key step qualifies: a group, a table of things, a dedupe, each with its key', () => {
    assert.deepEqual(plan([JOIN, GROUP, { filter: { filters: [{ field: 'total', op: 'gt', value: 0 }] } }], ['region', 'total']).part, { index: 2, kind: 'group', key: ['region'] });
    assert.deepEqual(plan([{ entity: { key: ['customer'], columns: ['region'], rule: 'first' } }], ['customer', 'region']).part, { index: 1, kind: 'entity', key: ['customer'] });
    assert.deepEqual(plan([{ dedupe: { by: ['customer'], latest: 'amount' } }], ['customer', 'amount']).part, { index: 1, kind: 'dedupe', key: ['customer'] });
});

test('an unpivot keeps rows of their own: their ids carry the source row\'s before a colon', () => {
    const p = plan([{ unpivot: { columns: ['jan', 'feb'], name: 'month', value: 'value' } }], ['customer', 'month', 'value']);
    assert.equal(p.ok, true, JSON.stringify(p));
    assert.equal(p.splitIds, true);
});

test('what does not qualify says why', () => {
    const reason = (steps, fields, from) => { const p = plan(steps, fields, from); return [p.ok, p.reason]; };
    assert.deepEqual(reason([{ union: { table: OTHER.id } }], ['customer']), [false, 'union']);
    assert.deepEqual(reason([{ join: { ...JOIN.join, rows: 'both' } }], ['customer', 'label']), [false, 'join_both']);
    assert.deepEqual(reason([{ join: { ...JOIN.join, table: MODEL_REGIONS.id } }], ['customer', 'label']), [false, 'join_not_raw']);
    assert.deepEqual(reason([{ group: { by: ['region', 'customer'], aggregates: { total: 'sum(amount)' } } }, { group: { by: ['region'], aggregates: { n: 'sum(total)' } } }], ['region', 'n']), [false, 'two_keys']);
    assert.deepEqual(reason([{ unpivot: { columns: ['jan', 'feb'], name: 'month', value: 'value' } }, { group: { by: ['month'], aggregates: { total: 'sum(value)' } } }], ['month', 'total']), [false, 'unpivot_and_key']);
    assert.deepEqual(reason([], ['code'], MODEL_REGIONS.id), [false, 'not_raw']);
    assert.deepEqual(reason([{ derive: { x: 'nope(' } }], ['customer']), [false, 'recipe_invalid']);
});

test('the key of a source row is the id its key step gives the row it makes (same SQL, same values)', () => {
    const t = tableWith([GROUP], ['region', 'total']);
    const p = incrementalPlan(MODEL(t), t);
    const keys = compilePartKeys(MODEL(t), t, p.part, { access: () => ({ where: '1=1', params: [] }), rowIdKey: () => 'ab'.repeat(32) });
    assert.match(keys.sql, /SELECT "id" AS "src", \('gr_' \|\| left\(encode\(sha256\(/);
    assert.match(keys.sql, /json_build_array\("region"\)/);
    assert.throws(() => compilePartKeys(MODEL(t), t, p.part, { access: () => ({ where: '1=1', params: [] }) }), /secret of the table/);
});
