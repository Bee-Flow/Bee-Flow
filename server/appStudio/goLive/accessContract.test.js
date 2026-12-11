'use strict';

/**
 * The access contract (goLive/accessContract.mts): built per role plus public from the
 * definition and the model, and compared in two directions.
 *
 * Run: cd server && node --require ./testUtils/registerFeatures.js --test appStudio/goLive/accessContract.test.js
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const { buildAccessContract, compareContracts, emptyContract, registerContractInput } = require('./accessContract.mts');
const { sampleDef, sampleModel, variant } = require('./goLive.testkit');

const base = () => buildAccessContract(sampleDef(), sampleModel());
const diff = (change) => {
    const v = variant(change);
    return compareContracts(base(), buildAccessContract(v.def, v.model));
};
const codes = (lines) => lines.map((l) => `${l.code}:${l.direction}:${l.role ?? '-'}:${l.subject}`);

test('per role: the screens it opens, the actions it runs and a class per table and verb', () => {
    const c = base();
    assert.deepEqual(Object.keys(c.roles).sort(), ['manager', 'public', 'sales']);
    assert.deepEqual(c.roles.sales.screens, ['scr_intake', 'scr_orders']);
    assert.deepEqual(c.roles.manager.screens, ['scr_admin', 'scr_intake', 'scr_orders']);
    assert.ok(c.roles.sales.actions.includes('act_approve'));
    assert.deepEqual(c.roles.sales.tables.orders, { read: 'own', create: 'all', update: 'own', delete: 'none', hidden: [], readOnly: [] });
    assert.equal(c.roles.manager.tables.orders.read, 'all');
    assert.deepEqual(c.publicSurface, { screens: ['scr_intake'], actions: ['act_intake'] });
    assert.equal(c.roles.public.tables.orders.read, 'none');
    assert.deepEqual(c.roleMapping, { default: 'sales', byGroup: { g_mgr: 'manager' } });
    assert.deepEqual(c.effects.act_approve, { tables: ['tbl_orders'], mail: false, automations: [], connectors: [] });
});

test('a row rule on a role makes the class rowFilter, between own and all', () => {
    const v = variant((_d, m) => {
        m.tables[0].access.roles.sales.read = 'all';
        m.tables[0].access.rowFilters = { sales: 'record.status == "open"' };
    });
    const c = buildAccessContract(v.def, v.model);
    assert.equal(c.roles.sales.tables.orders.read, 'rowFilter');
    const lines = compareContracts(base(), c);
    assert.deepEqual(codes(lines), ['table_wider:weaker:sales:orders.read']);
    assert.equal(lines[0].from, 'own');
    assert.equal(lines[0].to, 'rowFilter');
});

test('a wider table class is weaker, a narrower one only stronger', () => {
    assert.deepEqual(codes(diff((_d, m) => { m.tables[0].access.roles.sales.read = 'all'; })), ['table_wider:weaker:sales:orders.read']);
    assert.deepEqual(codes(diff((_d, m) => { m.tables[0].access.roles.manager.delete = 'none'; })), ['table_narrower:stronger:manager:orders.delete']);
});

test('a lost action ("sales loses approve"), a changed role mapping and a new mail step in a public action are each their own line', () => {
    const lines = diff((d, m) => {
        d.screens[0].sections[0].children[1].visibleToRoles = ['manager'];
        m.roleMapping.byGroup.g_mgr = 'sales';
        d.actions.act_intake.steps.push({ kind: 'send_email', to: { kind: 'static', value: 'x@example.test' }, subject: { kind: 'static', value: 'New' } });
    });
    const keys = lines.map((l) => l.key);
    assert.ok(keys.includes('action_lost:sales:act_approve'), keys.join(', '));
    assert.ok(keys.includes('role_mapping_changed:-:group:g_mgr'), keys.join(', '));
    assert.ok(keys.includes('effect_added:public:act_intake:mail'), keys.join(', '));
    assert.equal(new Set(keys).size, keys.length, 'one line per change, each with its own key');
    assert.equal(lines.find((l) => l.code === 'action_lost').direction, 'lost');
    assert.equal(lines.find((l) => l.code === 'role_mapping_changed').direction, 'weaker');
});

test('a first publication is all weaker against the empty contract', () => {
    const lines = compareContracts(emptyContract(), base());
    assert.ok(lines.length > 0);
    assert.ok(lines.every((l) => l.direction === 'weaker'));
});

test('another part adds its own input and its own lines', () => {
    registerContractInput({
        name: 'probe',
        build: (def) => (def.meta.name === 'Orders' ? 1 : 2),
        compare: (b, a) => (a > b ? [{ key: 'probe:-:x', code: 'probe', direction: 'weaker', role: null, subject: 'x', text: 'wider' }] : []),
    });
    const lines = diff((d) => { d.meta.name = 'Other'; });
    assert.deepEqual(lines.map((l) => l.code), ['probe']);
    registerContractInput({ name: 'probe', build: () => 0, compare: () => [] });
});

test('a measure that becomes visible to a role is a widening; a measure hidden from it is not', () => {
    const withMeasure = (hiddenFromSales) => variant((_d, m) => {
        m.tables[0].fields[1].access = hiddenFromSales ? { read: ['manager'] } : undefined;
        m.measures = [{ id: 'msr_amt001', key: 'amount_total', table: 'orders', agg: { fn: 'sum', field: 'amount' } }];
    });
    const hidden = withMeasure(true);
    const shown = withMeasure(false);
    const before = buildAccessContract(hidden.def, hidden.model);
    assert.deepEqual(before.extra.measures.hidden.sales, ['amount_total']);
    const lines = compareContracts(before, buildAccessContract(shown.def, shown.model)).filter((l) => l.code === 'measure_visible');
    assert.deepEqual(codes(lines), ['measure_visible:weaker:sales:measure:amount_total']);
    assert.deepEqual(compareContracts(buildAccessContract(shown.def, shown.model), before).filter((l) => l.code === 'measure_visible'), []);
});

const contractOf = (change) => { const v = variant(change); return buildAccessContract(v.def, v.model); };

test('a role people hold through membership keeps its lines: `member` reaching more rows is weaker', () => {
    const member = (rights) => contractOf((_d, m) => { m.tables[0].access.roles.member = rights; });
    const lines = compareContracts(member({ read: 'none' }), member({ read: 'all', update: 'all', delete: 'all' }));
    assert.deepEqual(codes(lines), ['table_wider:weaker:member:orders.read', 'table_wider:weaker:member:orders.update', 'table_wider:weaker:member:orders.delete']);
    // A role the model no longer declares, whose members still hold it, keeps its lines as well.
    const dropManager = (m, rights) => { m.roles = m.roles.filter((role) => role.label !== 'Manager'); m.roleMapping.byGroup = {}; m.tables[0].access.roles.manager = rights; };
    const removed = (rights) => contractOf((_d, m) => dropManager(m, rights));
    assert.ok(codes(compareContracts(removed({ read: 'own' }), removed({ read: 'all' }))).includes('table_wider:weaker:manager:orders.read'));
});

test('the role `app` nobody is given has no lines; mapped or declared it has, named by who it is', () => {
    const app = (rights, change = () => {}) => contractOf((_d, m) => { m.tables[0].access.roles.app = rights; change(m); });
    assert.deepEqual(compareContracts(app({ read: 'none' }), app({ read: 'all' })), []);
    const mapped = (m) => { m.roleMapping.default = 'app'; };
    const everyone = compareContracts(app({ read: 'none' }, mapped), app({ read: 'all' }, mapped)).find((l) => l.role === 'app');
    assert.equal(everyone.msg.values.role.key, 'studio_golive.role_everyone');
    const declared = (m) => { m.roles.push({ key: 'app', label: 'Field staff' }); };
    const named = compareContracts(app({ read: 'none' }, declared), app({ read: 'all' }, declared)).find((l) => l.role === 'app');
    assert.deepEqual([named.msg.values.role.key, named.msg.values.role.values.name], ['studio_golive.role_named', 'Field staff']);
});
