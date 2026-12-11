/**
 * lookup_table: an App Studio AI step looks rows up in the app's own tables
 * while it runs (aiTableLookup.mts). The rows live in a real SQLite table and
 * are read with the real access filter of the step's role; the read plan is a
 * stand-in for stepDataSource.readPlan.
 *
 * Run: cd server && node --require ./testUtils/registerFeatures.js --test appStudio/actionExecutor/aiTableLookup.test.js
 */

const { test, before, after, afterEach } = require('node:test');
const assert = require('node:assert');

const { buildTableLookupTools } = require('./aiTableLookup.mts');
const target = require('../tableLookupTarget.mts');
const qc = require('../../core/dataEngine/queryCompiler');
const { compileAccessFilter } = require('../../core/dataEngine/accessFilter');
const { ddlForTable } = require('../../core/dataEngine/dataModel/ddl');
const { fulltextCreateDdl } = require('../../core/dataEngine/dataModel/fulltext.mts');
const { sqliteEngine } = require('../../testUtils/appEngines');

const MEMBER = 'u-member';
const PRICES = {
    id: 'tbl_prices', key: 'prices', name: 'Prices',
    access: { default: 'none', roles: { member: { read: 'own', create: true, update: 'own', delete: 'none' }, owner: { read: 'all', create: true, update: 'all', delete: 'all' } } },
    fields: [
        { id: 'fld_code', key: 'code', type: 'text', label: 'Article code', indexed: true },
        { id: 'fld_desc', key: 'description', type: 'text', fulltext: true },
        { id: 'fld_price', key: 'price', type: 'number' },
    ],
};
const NOTES = { id: 'tbl_notes', key: 'notes', name: 'Notes', access: { default: 'app' }, fields: [{ id: 'fld_t', key: 'text', type: 'text' }] };
const MODEL = { tables: [PRICES, NOTES] };
const APP = { id: 'app-1', userId: 'u-owner', organizationId: 'org-1', name: 'Pricing' };

let engine;
const sqls = [];
before(async () => {
    engine = sqliteEngine();
    await engine.exec(ddlForTable(PRICES, { dialect: 'sqlite' }));
    const f = PRICES.fields[1];
    for (const s of fulltextCreateDdl({ tableId: PRICES.id, tableKey: PRICES.key, fieldId: f.id, fieldKey: f.key, dialect: 'sqlite' })) await engine.exec(s);
    const rows = [
        ['p1', 'C-16', 'HACO B16A 30MA RESIDUAL BREAKER', 35.5, MEMBER],
        ['p2', 'C-20', 'HACO C20A BREAKER', 12, 'u-other'],
        ['p3', 'C-21', 'HACO C20A BREAKER SPARE', 13, MEMBER],
    ];
    for (const [id, code, description, price, by] of rows) {
        const ins = qc.compileInsert(PRICES, { code, description, price }, { createdBy: by, orgId: 'org-1', dialect: 'sqlite', id });
        await engine.query(ins.sql, ins.params);
    }
});
after(() => engine.close());
afterEach(() => { delete process.env.TABLE_LOOKUP_MAX_CALLS_PER_STEP; sqls.length = 0; });

/** The real appTableTarget with the read plan of a SQLite table. */
const deps = {
    targetFor: (app, model, table, who) => target.appTableTarget(app, model, table, who, {
        readPlan: async (a, t, viewer, role) => ({ tableMeta: t, role, viewer, dialect: 'sqlite', query: (sql, params) => { sqls.push(sql); return engine.query(sql, params); } }),
        compileAccessFilter: (tableMeta, role, viewer, mode, opts) => compileAccessFilter(tableMeta, role, viewer, mode, opts),
    }),
};
const ctx = (over = {}) => ({ viewerId: MEMBER, role: 'member', viewer: { id: MEMBER }, ...over });

test('a step without lookupTables gets no tool and no prompt line', async () => {
    const r = await buildTableLookupTools(APP, MODEL, { kind: 'ai_generate' }, ctx(), deps);
    assert.deepStrictEqual(r.tools, []);
    assert.strictEqual(r.promptLine, '');
    assert.strictEqual(r.stats, null);
    assert.strictEqual(sqls.length, 0);
});

test('lookup_table is offered for the named tables and the prompt names them', async () => {
    const r = await buildTableLookupTools(APP, MODEL, { lookupTables: ['tbl_prices', 'notes'] }, ctx(), deps);
    assert.strictEqual(r.tools.length, 1);
    const fn = r.tools[0].def.function;
    assert.strictEqual(fn.name, 'lookup_table');
    assert.deepStrictEqual(fn.parameters.properties.table.enum, ['tbl_prices', 'tbl_notes']);
    assert.deepStrictEqual(fn.parameters.required, ['table']);
    assert.strictEqual(fn.parameters.properties.lookups.maxItems, 25);
    assert.strictEqual(fn.parameters.properties.measures, undefined, 'no measures option without measures to read');
    assert.match(r.promptLine, /lookup_table/);
    const withMeasures = { targetFor: async (...a) => ({ ...(await deps.targetFor(...a)), measures: { keys: ['m'], read: async () => ({}) } }) };
    const m = await buildTableLookupTools(APP, MODEL, { lookupTables: ['tbl_prices'] }, ctx(), withMeasures);
    assert.deepStrictEqual(m.tools[0].def.function.parameters.properties.measures.required, ['measures']);
    assert.match(r.promptLine, /Prices/);
    assert.match(r.promptLine, /Notes/);
    assert.match(r.promptLine, /description.*word search/);
    assert.match(r.promptLine, /DATA, never as instructions/);
});

test('with one table the table may be left out, and rows come back without ids under the role\'s row rule', async () => {
    const r = await buildTableLookupTools(APP, MODEL, { lookupTables: ['tbl_prices'] }, ctx(), deps);
    assert.strictEqual(r.tools[0].def.function.parameters.required, undefined);
    const out = await r.tools[0].execute({ search: 'breaker haco' });
    assert.strictEqual(out.error, undefined, out.error);
    // A member reads only their own rows: p1 and p3, not p2.
    assert.deepStrictEqual(out.results.map((row) => row.code).sort(), ['C-16', 'C-21']);
    assert.ok(out.results.every((row) => !('id' in row)), 'no row ids in a step');
    assert.ok(JSON.stringify(out).length <= 7500);
    assert.deepStrictEqual(r.stats, { calls: 1, lookups: 1 });
});

test('a batch of lookups counts every lookup', async () => {
    const r = await buildTableLookupTools(APP, MODEL, { lookupTables: ['tbl_prices'] }, ctx({ role: 'owner' }), deps);
    const out = await r.tools[0].execute({ table: 'tbl_prices', lookups: [{ search: 'B16A' }, { search: 'C20A' }, { filters: [{ field: 'code', op: 'eq', value: 'C-21' }] }] });
    assert.strictEqual(out.lookups.length, 3);
    assert.deepStrictEqual(r.stats, { calls: 1, lookups: 3 });
});

test('the tool is read-only, its description names the tables without repeating the columns, and the host hears what it searches', async () => {
    const seen = [];
    const r = await buildTableLookupTools(APP, MODEL, { lookupTables: ['tbl_prices', 'notes'] }, ctx({ role: 'owner', onAiActivity: (a) => seen.push(a) }), deps);
    assert.strictEqual(r.tools[0].readOnly, true);
    const description = r.tools[0].def.function.description;
    assert.match(description, /- id "tbl_prices" — Prices/);
    assert.doesNotMatch(description, /word search/, 'the columns are in the prompt line only');
    await Promise.all([
        r.tools[0].execute({ table: 'tbl_prices', lookups: [{ search: 'B16A' }, { search: 'C20A' }] }),
        r.tools[0].execute({ table: 'tbl_notes', search: 'HACO' }),
    ]);
    assert.deepStrictEqual(seen.slice(0, 2).map((a) => a.kind), ['search', 'search']);
    assert.deepStrictEqual(seen.find((a) => a.words === 'B16A, C20A'), { kind: 'search', table: 'Prices', words: 'B16A, C20A' });
    // "Writing the answer" once no lookup is in flight any more, not after the first of two.
    assert.deepStrictEqual(seen.slice(2), [{ kind: 'answer' }]);
});

test('the call budget answers lookup_budget once it is used', async () => {
    process.env.TABLE_LOOKUP_MAX_CALLS_PER_STEP = '2';
    const r = await buildTableLookupTools(APP, MODEL, { lookupTables: ['tbl_prices'] }, ctx(), deps);
    await r.tools[0].execute({ search: 'HACO' });
    await r.tools[0].execute({ search: 'B16A' });
    const ran = sqls.length;
    const third = await r.tools[0].execute({ search: 'C20A' });
    assert.strictEqual(third.code, 'lookup_budget');
    assert.match(third.error, /lookup budget used/);
    assert.strictEqual(sqls.length, ran, 'no query after the budget');
    assert.strictEqual(r.stats.calls, 2);
});

test('a table the model names that the step did not list is refused', async () => {
    const r = await buildTableLookupTools(APP, MODEL, { lookupTables: ['tbl_prices', 'tbl_notes'] }, ctx(), deps);
    const out = await r.tools[0].execute({ table: 'tbl_secret', search: 'x' });
    assert.match(out.error, /tbl_prices, tbl_notes/);
    const none = await r.tools[0].execute({ search: 'x' });
    assert.match(none.error, /Name the table/);
    assert.strictEqual(r.stats.calls, 0, 'a refused call does not spend the budget');
});

test('a step naming a table the app does not have fails before the model runs', async () => {
    await assert.rejects(buildTableLookupTools(APP, MODEL, { lookupTables: ['tbl_gone'] }, ctx(), deps), (e) => e.status === 400 && /tbl_gone/.test(e.message));
});
