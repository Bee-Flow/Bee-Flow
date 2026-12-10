/**
 * `datatable_query` on an App Studio table with the calls that ask ABOUT a table
 * (describe, find_values, aggregate) and with an empty answer that lists the
 * nearest stored values: the grant's own-rows scope holds for them, and the
 * privacy shield scans every stored value they hand the model. The app-side
 * decisions are the real ones (appStudio/tableLookupTarget.mts, the real access
 * filter, the real profile source); the app store, the profile store and the
 * person's role are stand-ins, and the rows live in a real SQLite table.
 *
 * Run: cd server && node --require ./testUtils/registerFeatures.js --test core/tools/datatableTools.appTableOps.test.js
 */

const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert');

const T = require('./datatableTools');
const target = require('../../appStudio/tableLookupTarget.mts');
const profiles = require('../../appStudio/tableProfiles.mts');
const qc = require('../dataEngine/queryCompiler');
const { compileAccessFilter } = require('../dataEngine/accessFilter');
const { ddlForTable } = require('../dataEngine/dataModel/ddl');
const { sqliteEngine } = require('../../testUtils/appEngines');

const MEMBER = 'u-member';
const ORDERS = {
    id: 'tbl_orders', key: 'orders', name: 'Orders',
    access: { default: 'none', roles: { member: { read: 'all', create: true, update: 'own', delete: 'none' } } },
    fields: [
        { id: 'fld_cust', key: 'customer', type: 'text' },
        { id: 'fld_desc', key: 'description', type: 'text' },
        { id: 'fld_brand', key: 'brand', type: 'text' },
        { id: 'fld_qty', key: 'qty', type: 'number' },
        { id: 'fld_size', key: 'frame_cm', type: 'number' },
    ],
    derive: [{ id: 'r1', kind: 'regex', target: 'frame_cm', from: 'description', patterns: ['(\\d+) ?cm'] }],
};
const MODEL = { tables: [ORDERS], roleMapping: { default: 'member' } };
const APP = { id: 'app-1', userId: 'u-owner', organizationId: 'acme', isPublished: true, name: 'Shop' };
const ID = 'app-1/tbl_orders';

let engine;
before(async () => {
    engine = sqliteEngine();
    await engine.exec(ddlForTable(ORDERS, { dialect: 'sqlite' }));
    const rows = [
        ['o1', 'Anna Bos', 'TORVEL city bike 54 cm', 'TORVEL', 2, 54, MEMBER],
        ['o2', 'Piet Pieters', 'VANTRO race bike', 'VANTRO', 5, null, 'u-other'],
        ['o3', 'Kees Smit', 'MERLOK mountain bike 50 cm', 'MERLOK', 1, 50, 'u-other'],
    ];
    for (const [id, customer, description, brand, qty, frame, by] of rows) {
        const ins = qc.compileInsert(ORDERS, { customer, description, brand, qty, frame_cm: frame }, { createdBy: by, orgId: 'acme', dialect: 'sqlite', id });
        await engine.query(ins.sql, ins.params);
    }
});
after(() => engine.close());
beforeEach(() => profiles._resetSchedule());

/** The profile store and bookkeeping of the app, in memory. */
function profileDeps() {
    const kept = new Map();
    return {
        store: () => ({
            get: async (appId, tableId) => kept.get(`${appId}/${tableId}`) || null,
            put: async (appId, tableId, v) => { kept.set(`${appId}/${tableId}`, { ...v, computedAt: 'now' }); },
        }),
        tableState: async () => ({ dataVersion: 1, rows: 3 }),
        ownerQuery: () => (sql, params) => engine.query(sql, params),
    };
}

function appDeps(pd) {
    return {
        getApp: async (id) => (id === APP.id ? APP : null),
        canReadApp: async () => true,
        appStudioUsable: async () => true,
        getModel: async () => MODEL,
        resolveRole: async () => 'member',
        withViewerAttributes: async (viewer) => viewer,
        readPlan: async (app, table, viewer, role) => ({ tableMeta: table, role, viewer, dialect: 'sqlite', query: (sql, params) => engine.query(sql, params) }),
        compileAccessFilter: (tableMeta, role, viewer, mode, opts) => compileAccessFilter(tableMeta, role, viewer, mode, opts),
        relatedTables: () => ({}),
        trigramSchema: async () => null,
        profileDeps: pd,
    };
}

/** A shield that replaces every customer name with a placeholder, as a redacting org policy does. */
const NAMES = ['Anna Bos', 'Piet Pieters', 'Kees Smit'];
function redactingShield(seen) {
    return async (arg) => {
        seen.push(arg.text);
        let text = arg.text;
        for (const n of NAMES) text = text.split(n).join('[PERSON]');
        return text === arg.text ? { outcome: 'pass', text, piiStatus: 'none' } : { outcome: 'redacted', text, piiStatus: 'found' };
    };
}

function harness({ scope = 'all', shield } = {}) {
    const seen = [];
    const pd = profileDeps();
    const grants = { [ID]: { scope, columns: '*' } };
    const deps = {
        agentStore: { getForRuntime: async (id) => ({ id, config: { tools: { appTables: grants } } }) },
        askerContext: async () => ({ orgIds: new Set(['acme']), userGroups: [] }),
        userStore: { getUser: async () => ({ organizationId: 'acme', orgRole: null }) },
        resolveDatatableForStep: async () => { throw new Error('not a datatable'); },
        appTableTargetForAsker: (appId, tableId, asker) => target.appTableTargetForAsker(appId, tableId, asker, appDeps(pd)),
        applyShield: shield ? shield(seen) : async (arg) => { seen.push(arg.text); return { outcome: 'pass', text: arg.text, piiStatus: 'none' }; },
        SHIELD_OUTCOME: { PASS: 'pass', REDACTED: 'redacted', SKIPPED: 'skipped' },
    };
    const ask = (args) => T.executeDatatableTool('datatable_query', { datatable_id: ID, ...args }, { userId: MEMBER, agentId: 'agent-1', deps });
    return { deps, seen, ask, grants };
}

const leaks = (value, names) => names.filter((n) => JSON.stringify(value).includes(n));

// ── scope: 'own' ────────────────────────────────────────────────────

test('scope own: describe counts only the rows the person asking created, never the owner\'s profile of every row', async () => {
    const { ask } = harness({ scope: 'own' });
    const result = await ask({ describe: ['customer', 'qty'] });
    assert.ok(!result.error, result.error);
    assert.strictEqual(result.describe.rows, 1, 'one row is theirs');
    assert.deepStrictEqual(leaks(result, ['Piet Pieters', 'Kees Smit']), [], 'no value of a row they did not create');
});

test('scope own: the tool description lists no value of a row the person asking did not create', async () => {
    const { deps, ask, grants } = harness({ scope: 'all' });
    // The owner's profile of every row is cached by a reader who sees them all ...
    await ask({ describe: true });
    grants[ID].scope = 'own';
    // ... and an own-rows grant must not read it.
    const [def] = await T.buildDatatableTools({ userId: MEMBER, agentConfig: { tools: { appTables: grants } }, deps });
    assert.deepStrictEqual(leaks(def.function.description, ['Piet Pieters', 'Kees Smit', 'VANTRO', 'MERLOK']), []);
});

test('scope all: describe answers the profile of every row the role may read', async () => {
    const { ask } = harness({ scope: 'all' });
    const result = await ask({ describe: ['customer'] });
    assert.strictEqual(result.describe.rows, 3);
});

// ── the privacy shield ──────────────────────────────────────────────

test('the shield scans the values describe lists, and the model gets them redacted', async () => {
    const { ask, seen } = harness({ shield: redactingShield });
    const result = await ask({ describe: ['customer'] });
    assert.ok(seen.some((t) => t.includes('Piet Pieters')), 'the scanned text holds the listed values');
    assert.deepStrictEqual(leaks(result, NAMES), [], 'no name reaches the model');
    assert.match(result.privacy, /placeholders/);
});

test('the shield scans what find_values found', async () => {
    const { ask, seen } = harness({ shield: redactingShield });
    const result = await ask({ find_values: { terms: ['piet'], columns: ['customer'] } });
    assert.ok(seen.some((t) => t.includes('Piet Pieters')));
    assert.deepStrictEqual(leaks(result, NAMES), []);
});

test('the shield scans the groups of an aggregate', async () => {
    const { ask, seen } = harness({ shield: redactingShield });
    const result = await ask({ aggregate: { op: 'sum', field: 'qty', group_by: ['customer'] } });
    assert.ok(seen.some((t) => t.includes('Kees Smit')));
    assert.deepStrictEqual(leaks(result, NAMES), []);
});

test('the shield scans the nearest stored values an empty answer lists', async () => {
    const { ask, seen } = harness({ shield: redactingShield });
    const result = await ask({ filters: [{ field: 'customer', op: 'eq', value: 'Anna Boss' }] });
    assert.ok(seen.some((t) => t.includes('Anna Bos')), 'the note with the nearest values is scanned');
    assert.deepStrictEqual(leaks(result, NAMES), []);
});

test('a shield that refuses the table refuses an op answer too', async () => {
    const { ask } = harness({ shield: () => async () => ({ outcome: 'skipped', reason: 'blocked', piiStatus: 'found' }) });
    const result = await ask({ find_values: { terms: ['piet'], columns: ['customer'] } });
    assert.ok(result.error);
    assert.deepStrictEqual(leaks(result, NAMES), []);
});

// ── derived fields ──────────────────────────────────────────────────

test('a derived field the rules found nothing for reads "null (not found)" in the chat answer', async () => {
    const { ask } = harness();
    const result = await ask({ filters: [{ field: 'brand', op: 'eq', value: 'VANTRO' }], fields: ['brand', 'frame_cm'] });
    assert.strictEqual(result.results[0].frame_cm, 'null (not found)');
});
