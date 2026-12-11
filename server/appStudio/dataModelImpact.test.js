'use strict';
/**
 * The data model section of "What changes" (dataModelImpact.mts): a changed measure, a recipe and
 * wider access each have a line named by the part key of their object, in the section the check
 * before publication shows.
 * Run: cd server && node --require ./testUtils/registerFeatures.js --test appStudio/dataModelImpact.test.js
 */

const { test } = require('node:test');
const assert = require('node:assert/strict');

const { dataModelSection } = require('./dataModelImpact.mts');
const { computeImpact, registerImpactSection } = require('./goLive/impact.mts');

const published = () => ({
    roles: [{ key: 'member' }], roleMapping: { default: 'member' },
    tables: [{ id: 'tbl_orders', key: 'orders', name: 'Orders', access: { default: 'none' }, fields: [{ id: 'fld_1', key: 'amount', type: 'number', access: { read: ['manager'] } }] }],
    measures: [{ id: 'msr_rev1', key: 'revenue', table: 'orders', agg: { fn: 'sum', field: 'amount' } }, { id: 'msr_old1', key: 'old' }],
});

test('a changed measure, a new recipe and wider access each have their line, named by their object', () => {
    const now = published();
    now.measures[0].agg.fn = 'avg';
    now.measures.splice(1, 1, { id: 'msr_new1', key: 'count' });
    now.tables[0].recipe = { steps: [] };
    now.tables[0].fields[0].access = { read: ['manager', 'member'] };
    now.roles.push({ key: 'auditor', label: 'Auditor' });
    now.directory = { orgMembers: true };
    const lines = dataModelSection({ publishedModel: published(), model: now }).map((c) => `${c.area}|${c.id}|${c.change}`);
    assert.deepEqual(lines, [
        'measure|model:measure:msr_rev1|changed',
        'measure|model:measure:msr_new1|added',
        'measure|model:measure:msr_old1|removed',
        'recipe|model:recipe:tbl_orders|added',
        'access|model:access|added',
        'access|model:access|changed',
        'access|model:table:tbl_orders|changed',
    ]);
    const wider = dataModelSection({ publishedModel: published(), model: now }).find((c) => c.id === 'model:table:tbl_orders');
    assert.match(wider.text, /wider rights on amount/);
});

test('a removed field and a narrower table rule are no access that gets wider', () => {
    const now = published();
    now.tables[0].fields = [];
    now.tables[0].access = { default: 'none', roles: {} };
    const was = published();
    was.tables[0].access = { default: 'app', roles: { member: { read: 'all' } } };
    assert.deepEqual(dataModelSection({ publishedModel: was, model: now }), []);
});

test('a table rule that lets a role reach more rows, or a lost row rule, is a line of that table', () => {
    const now = published();
    now.tables[0].access = { default: 'none', roles: { member: { read: 'all', update: 'own' } } };
    const was = published();
    was.tables[0].access = { default: 'none', roles: {}, rowFilters: { member: { field: 'amount', op: 'gt', value: 0 } } };
    const lines = dataModelSection({ publishedModel: was, model: now });
    assert.deepEqual(lines.map((c) => `${c.area}|${c.id}`), ['access|model:table:tbl_orders']);
    assert.match(lines[0].text, /the role “member” may now read, change rows/);
    assert.match(lines[0].text, /row rule of the role “member” is removed/);
    // The line travels as a key with values, so the editor says it in the person's language.
    assert.equal(lines[0].msg.key, 'studio_golive.access_table_rules');
    assert.equal(lines[0].msg.values.table, 'Orders');
});

test('the role `app` is everyone only while the default mapping gives it; otherwise it is named', () => {
    const wider = (mapping) => {
        const now = published();
        now.roleMapping = { default: mapping };
        now.tables[0].access = { default: 'none', roles: { app: { read: 'all' } } };
        const was = published();
        was.roleMapping = { default: mapping };
        return dataModelSection({ publishedModel: was, model: now })[0].msg.values.lines[0].values.who;
    };
    assert.equal(wider('app').key, 'studio_golive.role_everyone');
    assert.deepEqual([wider('member').key, wider('member').values.name], ['studio_golive.role_named', 'app']);
});

test('a new table that gives public visitors a right has its line', () => {
    const now = published();
    now.tables.push({ id: 'tbl_leads', key: 'leads', name: 'Leads', access: { default: 'none', roles: { public: { create: true } } }, fields: [] });
    const lines = dataModelSection({ publishedModel: published(), model: now });
    assert.deepEqual(lines.map((c) => `${c.area}|${c.id}|${c.change}`), ['access|model:table:tbl_leads|added']);
    assert.match(lines[0].text, /new table “Leads” gives anonymous visitors a right/);
});

test('nothing changed: no lines; the section shows in the impact of the check before publication', () => {
    assert.deepEqual(dataModelSection({ publishedModel: published(), model: published() }), []);
    registerImpactSection('dataModel', dataModelSection);
    const now = published();
    now.measures[0].key = 'turnover';
    const impact = computeImpact({ publishedDef: {}, publishedModel: published(), def: {}, model: now, tests: [] });
    assert.deepEqual(impact.sections.dataModel.map((c) => c.text), ['Changed: the measure “turnover”']);
});
