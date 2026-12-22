'use strict';

/**
 * The impact analysis (goLive/impact.mts) and the fingerprint (goLive/fingerprint.mts).
 *
 * Run: cd server && node --require ./testUtils/registerFeatures.js --test appStudio/goLive/impact.test.js
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const { computeImpact, registerImpactSection } = require('./impact.mts');
const { fingerprintOf, platformVersion } = require('./fingerprint.mts');
const { sampleDef, sampleModel, variant } = require('./goLive.testkit');

const TESTS = [
    { id: 't_a', name: 'approve sets status', kind: 'action', target: { actionId: 'act_approve' }, touch: { writes: ['tbl_orders'] } },
    { id: 't_b', name: 'intake writes a lead', kind: 'action', target: { actionId: 'act_intake' }, touch: null },
];
const impactOf = (change) => {
    const v = variant(change);
    return computeImpact({ publishedDef: sampleDef(), publishedModel: sampleModel(), def: v.def, model: v.model, tests: TESTS });
};

test('changes are listed per id, for the definition and the model', () => {
    const imp = impactOf((d, m) => {
        d.actions.act_approve.steps[0].values.status.value = 'done';
        d.screens.push({ id: 'scr_new', sections: [] });
        m.tables[0].fields.push({ key: 'due', type: 'date' });
        d.theme = { primary: '#123456' };
    });
    const lines = imp.changes.map((c) => `${c.area}:${c.id}:${c.change}`).sort();
    assert.deepEqual(lines, ['action:act_approve:changed', 'definition:theme:changed', 'field:orders.due:added', 'screen:scr_new:added']);
});

test('at a first publication every part is new: nothing reads as changed when nothing was live', () => {
    const imp = computeImpact({ publishedDef: null, publishedModel: null, def: { ...sampleDef(), theme: { primary: '#123456' }, homeScreenId: 'scr_home' }, model: sampleModel(), tests: TESTS });
    assert.ok(imp.changes.length > 0);
    assert.deepEqual(imp.changes.filter((c) => c.change !== 'added').map((c) => `${c.area}:${c.id}:${c.change}`), []);
    assert.ok(imp.changes.some((c) => c.area === 'definition' && c.id === 'theme' && c.text.startsWith('New: ')));
});

test('a change to one action touches its tests and its screens, not the tests of an untouched action', () => {
    const imp = impactOf((d) => { d.actions.act_approve.steps[0].values.status.value = 'done'; });
    assert.deepEqual(imp.affected.actions, ['act_approve']);
    assert.deepEqual(imp.affected.screens, ['scr_orders']);
    assert.deepEqual(imp.affected.tests.map((t) => t.id), ['t_a']);
});

test('public settings, record triggers, access and removed targets select the corresponding tests', () => {
    const changed = [
        { id: 'rights', kind: 'access', target: {} },
        { id: 'record', kind: 'trigger', target: { triggerId: 'trg_new' } },
        { id: 'guest', kind: 'public', target: { screenId: 'scr_other' } },
        { id: 'gone', kind: 'screen', target: { screenId: 'scr_orders' } },
    ];
    const v = variant((d, m) => {
        d.screens = d.screens.filter(s => s.id !== 'scr_orders');
        delete d.actions.act_intake;
        d.triggers = [{ id: 'trg_new', kind: 'record' }];
        d.publicAccess = { screenIds: ['scr_other'] };
        m.roleMapping = { default: 'staff' };
    });
    const tests = [...TESTS, ...changed.map(t => ({ ...t, name: t.id }))];
    const imp = computeImpact({ publishedDef: sampleDef(), publishedModel: sampleModel(), ...v, tests });
    assert.deepEqual(imp.affected.tests.map(t => t.id).sort(), ['gone', 'guest', 'record', 'rights', 't_b']);
});

test('a screen test follows its screen and the actions its clicks ran', () => {
    const tests = [
        { id: 's_screen', name: 'orders screen', kind: 'screen', target: { screenId: 'scr_orders' }, touch: null },
        { id: 's_click', name: 'approve by click', kind: 'screen', target: { screenId: 'scr_elsewhere' }, touch: { actions: ['act_approve'], writes: [] } },
        { id: 's_other', name: 'untouched', kind: 'screen', target: { screenId: 'scr_elsewhere' }, touch: { actions: ['act_intake'], writes: [] } },
    ];
    const v = variant((d) => { d.actions.act_approve.steps[0].values.status.value = 'done'; });
    const imp = computeImpact({ publishedDef: sampleDef(), publishedModel: sampleModel(), def: v.def, model: v.model, tests });
    assert.deepEqual(imp.affected.tests.map((t) => t.id).sort(), ['s_click', 's_screen']);
});

test('a type change names every screen and formula that uses the field, also on screens that did not change', () => {
    const imp = impactOf((_d, m) => { m.tables[0].fields.find((f) => f.key === 'amount').type = 'text'; });
    assert.deepEqual(imp.typeChanges.length, 1);
    const tc = imp.typeChanges[0];
    assert.deepEqual([tc.table, tc.field, tc.from, tc.to], ['orders', 'amount', 'number', 'text']);
    assert.deepEqual(tc.screens, ['scr_orders']);
    assert.deepEqual(tc.formulas.map((f) => f.expr), ['item.amount * 2']);
    assert.equal(tc.text, 'The field “Orders › amount” is read on Orders: check those screens after the change.', 'the screens by name, never their ids');
    assert.equal(tc.msg.key, 'studio_golive.type_change_read');
    assert.ok(imp.affected.screens.includes('scr_orders'), 'the unchanged screen runs in the round');
    assert.ok(!imp.changes.some((c) => c.area === 'screen'), 'no screen itself changed');
});

test('a removed field touches the actions that write it, and a test whose last run wrote the table', () => {
    const imp = impactOf((_d, m) => { m.tables[0].fields = m.tables[0].fields.filter((f) => f.key !== 'note'); });
    assert.deepEqual(imp.affected.actions, ['act_intake']);
    assert.deepEqual(imp.affected.tests.map((t) => t.id).sort(), ['t_a', 't_b']);
});

test('another part adds a section of its own', () => {
    registerImpactSection('probe', () => [{ area: 'probe', id: 'x', change: 'changed', text: 'x changed' }]);
    assert.deepEqual(impactOf(() => {}).sections.probe.map((c) => c.id), ['x']);
    registerImpactSection('probe', () => []);
});

test('the fingerprint follows the definition, the model and each test revision, never the platform version', () => {
    const tests = [{ id: 't_a', revision: 1 }, { id: 't_b', revision: 2 }];
    const a = fingerprintOf({ def: sampleDef(), model: sampleModel(), tests });
    const b = fingerprintOf({ def: sampleDef(), model: sampleModel(), tests: [...tests].reverse() });
    assert.equal(a.fingerprint, b.fingerprint, 'order of the tests does not matter');
    assert.notEqual(fingerprintOf({ def: sampleDef(), model: sampleModel(), tests: [{ id: 't_a', revision: 2 }, tests[1]] }).fingerprint, a.fingerprint);
    assert.notEqual(fingerprintOf({ ...variant((_d, m) => { m.tables[0].name = 'Other'; }), tests }).fingerprint, a.fingerprint);
    assert.ok(!JSON.stringify(a.parts).includes(platformVersion()) || platformVersion() === 'dev');
    assert.equal(a.parts.build, null, 'no build until code components exist');
});

/** The same value with every object's keys in reverse order, as a database that stores JSONB hands it back. */
const reordered = (v) => {
    if (Array.isArray(v)) return v.map(reordered);
    if (v && typeof v === 'object') return Object.fromEntries(Object.keys(v).reverse().map((k) => [k, reordered(v[k])]));
    return v;
};

test('the live version with its keys in another order is no change: "What changes" stays empty', () => {
    const def = sampleDef();
    def.theme = { primary: '#123456', radius: 'md' };
    def.meta = { name: 'Orders', description: 'Order intake', icon: 'Box' };
    const imp = computeImpact({ publishedDef: reordered(def), publishedModel: reordered(sampleModel()), def, model: sampleModel(), tests: TESTS });
    assert.deepEqual(imp.changes, []);
});

test('connections, sources and roles have their lines; every line names the part, never its id', () => {
    const imp = impactOf((d, m) => {
        m.connectors = [
            { id: 'con_crm', name: 'CRM', kind: 'rest' },
            { id: 'con_shop', name: 'Shop orders', kind: 'rest', load: { target: 'orders_raw' } },
        ];
        m.roles.push({ key: 'auditor', label: 'Auditor' });
        d.screens[0].sections[0].children[0].props.columns.pop();
        d.meta = { name: 'Orders 2' };
        d.nav = { items: [] };
        d.plan = { goal: 'faster intake' };
    });
    const lines = imp.changes.map((c) => `${c.area}|${c.change}|${c.text}`);
    assert.deepEqual(lines.sort(), [
        'connector|added|New: the connection “CRM”',
        'connector|added|New: the source “Shop orders”, a connection that loads rows',
        'definition|changed|Changed: other settings of the app',
        'definition|changed|Changed: the app\'s name, description and icon',
        'definition|changed|Changed: the menu',
        'role|added|New: the role “Auditor”',
        'screen|changed|Changed: the screen “Orders”',
    ]);
    for (const c of imp.changes) assert.ok(c.msg && c.msg.key.startsWith('studio_golive.change_'), `${c.text} carries a key`);
});

test('the tests section names a new, a changed and a removed test against the last publication', () => {
    const { testChanges } = require('./impact.mts');
    const previous = { tests: [{ id: 't_a', name: 'approve sets status', revision: 1 }, { id: 't_old', name: 'old check', revision: 2 }] };
    const now = [{ ...TESTS[0], revision: 2 }, { ...TESTS[1], revision: 1 }];
    assert.deepEqual(testChanges(previous, now).map((c) => c.text), [
        'Changed: the test “approve sets status”', 'New: the test “intake writes a lead”', 'Removed: the test “old check”',
    ]);
});

test('a sentence the data model section says is said once: a new role and a new default mapping are not repeated', () => {
    const { dataModelSection } = require('../dataModelImpact.mts');
    registerImpactSection('dataModel', dataModelSection);
    try {
        const imp = impactOf((_d, m) => {
            m.roles.push({ key: 'auditor', label: 'Auditor' });
            m.roleMapping.default = 'auditor';
        });
        const said = [...imp.changes, ...Object.values(imp.sections).flat()].map((c) => c.text);
        assert.ok(said.includes('New: the role “Auditor”'));
        assert.ok(said.includes('Changed: who gets which role'), JSON.stringify(said));
        assert.equal(said.length, new Set(said).size, JSON.stringify(said));
    } finally {
        registerImpactSection('dataModel', () => []);
    }
});

test('the calendar of the data model and the member list switched off have their line', () => {
    const was = { ...sampleModel(), directory: { orgMembers: true } };
    const now = { ...sampleModel(), directory: { orgMembers: false }, calendar: { timeZone: 'Europe/Amsterdam', fiscalYearStartMonth: 4 } };
    const imp = computeImpact({ publishedDef: sampleDef(), publishedModel: was, def: sampleDef(), model: now, tests: [] });
    assert.deepEqual(imp.changes.map((c) => c.text), [
        'New: the calendar of the data model (time zone and fiscal year)', 'Changed: whether the app reads the member list of the organisation',
    ]);
});
