/**
 * `datatable_query` on an App Studio table (config.tools.appTables): offered
 * only for a person who may open the app, read with the row rule of their role
 * in it, re-checked on every call. The app-side decisions are the real ones
 * (appStudio/tableLookupTarget.mts, the real access filter); the app store,
 * the data model and the person's role are stand-ins, and the rows live in a
 * real SQLite table.
 *
 * Run: cd server && node --require ./testUtils/registerFeatures.js --test core/tools/datatableTools.appTables.test.js
 */

const { test, before, after } = require('node:test');
const assert = require('node:assert');

const T = require('./datatableTools');
const target = require('../../appStudio/tableLookupTarget.mts');
const qc = require('../dataEngine/queryCompiler');
const { compileAccessFilter } = require('../dataEngine/accessFilter');
const { ddlForTable } = require('../dataEngine/dataModel/ddl');
const { sqliteEngine } = require('../../testUtils/appEngines');

const MEMBER = 'u-member';
const STRANGER = 'u-stranger';
const PRICES = {
    id: 'tbl_prices', key: 'prices', name: 'Prices',
    access: { default: 'none', roles: { member: { read: 'own', create: true, update: 'own', delete: 'none' } } },
    fields: [
        { id: 'fld_code', key: 'code', type: 'text' },
        { id: 'fld_desc', key: 'description', type: 'text' },
        { id: 'fld_price', key: 'price', type: 'number' },
    ],
};
const MODEL = { tables: [PRICES], roleMapping: { default: 'member' } };
const APP = { id: 'app-1', userId: 'u-owner', organizationId: 'acme', isPublished: true, name: 'Pricing' };
const GRANTS = { 'app-1/tbl_prices': { scope: 'all', columns: '*' } };

let engine;
before(async () => {
    engine = sqliteEngine();
    await engine.exec(ddlForTable(PRICES, { dialect: 'sqlite' }));
    const rows = [
        ['p1', 'HACO-16', 'HACO B16A 30MA BREAKER', 35.5, MEMBER],
        ['p2', 'HACO-20', 'HACO C20A BREAKER', 12, 'u-other'],
    ];
    for (const [id, code, description, price, by] of rows) {
        const ins = qc.compileInsert(PRICES, { code, description, price }, { createdBy: by, orgId: 'acme', dialect: 'sqlite', id });
        await engine.query(ins.sql, ins.params);
    }
});
after(() => engine.close());

/** The app side: who may open the app is the only thing a test changes. */
function appDeps(state) {
    return {
        getApp: async (id) => (id === APP.id ? APP : null),
        canReadApp: async (app, userId) => state.readers.has(userId),
        appStudioUsable: async () => true,
        getModel: async () => MODEL,
        resolveRole: async (app, userId) => (state.readers.has(userId) ? 'member' : null),
        withViewerAttributes: async (viewer) => viewer,
        readPlan: async (app, table, viewer, role) => {
            state.plans += 1;
            return { tableMeta: table, role, viewer, dialect: 'sqlite', query: (sql, params) => { state.queries.push(sql); return engine.query(sql, params); } };
        },
        compileAccessFilter: (tableMeta, role, viewer, mode, opts) => compileAccessFilter(tableMeta, role, viewer, mode, opts),
    };
}

function harness(state, grants = GRANTS) {
    const shield = [];
    const deps = {
        agentStore: { getForRuntime: async (id) => ({ id, config: { tools: { appTables: state.grants ?? grants } } }) },
        askerContext: async () => ({ orgIds: new Set(['acme']), userGroups: [] }),
        userStore: { getUser: async () => ({ organizationId: 'acme', orgRole: null }) },
        resolveDatatableForStep: async () => { throw new Error('not a datatable'); },
        appTableTargetForAsker: (appId, tableId, asker) => target.appTableTargetForAsker(appId, tableId, asker, appDeps(state)),
        applyShield: async (arg) => { shield.push(arg); return { outcome: 'pass', text: arg.text, piiStatus: 'none' }; },
        SHIELD_OUTCOME: { PASS: 'pass', REDACTED: 'redacted', SKIPPED: 'skipped' },
    };
    return { deps, shield };
}

const newState = (readers) => ({ readers: new Set(readers), plans: 0, queries: [] });

test('the app table is offered to a person who may open the app, and not to one who may not', async () => {
    const state = newState([MEMBER]);
    const { deps } = harness(state);
    const [def] = await T.buildDatatableTools({ userId: MEMBER, agentConfig: { tools: { appTables: GRANTS } }, deps });
    assert.deepStrictEqual(def.function.parameters.properties.datatable_id.enum, ['app-1/tbl_prices']);
    assert.match(def.function.description, /Pricing › Prices/);

    const none = await T.buildDatatableTools({ userId: STRANGER, agentConfig: { tools: { appTables: GRANTS } }, deps });
    assert.deepStrictEqual(none, [], 'no table the stranger may read, so no tool');
    assert.strictEqual(state.queries.length, 0, 'offering reads no rows');
});

test('a member reads only the rows their role in the app lets them see', async () => {
    const state = newState([MEMBER]);
    const { deps, shield } = harness(state);
    const result = await T.executeDatatableTool('datatable_query', { datatable_id: 'app-1/tbl_prices', search: 'haco breaker' }, { userId: MEMBER, agentId: 'agent-1', deps });
    assert.deepStrictEqual(result.results.map((r) => r.code), ['HACO-16'], 'the other user\'s row stays hidden');
    assert.strictEqual(result._sources[0].datatableId, 'app-1/tbl_prices');
    assert.strictEqual(shield[0].orgId, 'acme', 'the privacy policy of the app\'s organisation');
});

test('a member without access to the app gets no rows from it', async () => {
    const state = newState([]);
    const { deps, shield } = harness(state);
    const result = await T.executeDatatableTool('datatable_query', { datatable_id: 'app-1/tbl_prices', search: 'haco' }, { userId: STRANGER, agentId: 'agent-1', deps });
    assert.ok(result.error, 'a refusal, never an empty list');
    assert.ok(!('results' in result));
    assert.strictEqual(state.queries.length, 0, 'no SQL ran');
    assert.strictEqual(shield.length, 0);
});

test('the grant and the app access are checked again on every call', async () => {
    const state = newState([MEMBER]);
    const { deps } = harness(state);
    const ask = () => T.executeDatatableTool('datatable_query', { datatable_id: 'app-1/tbl_prices', search: 'haco' }, { userId: MEMBER, agentId: 'agent-1', deps });
    assert.ok((await ask()).results);
    state.readers.delete(MEMBER);
    assert.ok((await ask()).error, 'access taken away mid-turn stops the next call');
    state.readers.add(MEMBER);
    state.grants = {};
    assert.ok((await ask()).error, 'a grant removed mid-turn stops the next call');
});
