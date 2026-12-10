/**
 * lookup_table on a table with column rights: the tool description and the
 * step's prompt line list only the columns the step's role may read, so a hidden
 * field's key, label and select options never reach the model.
 *
 * Run: cd server && node --require ./testUtils/registerFeatures.js --test appStudio/actionExecutor/aiTableLookup.columnRights.test.js
 */

const { test } = require('node:test');
const assert = require('node:assert');

const { buildTableLookupTools } = require('./aiTableLookup.mts');
const { compileAccessFilter } = require('../../core/dataEngine/accessFilter');

const ROLE_ACCESS = { read: 'all', create: false, update: 'none', delete: 'none' };
const EMPLOYEES = {
    id: 'tbl_emp', key: 'employees', name: 'Employees',
    access: { default: 'none', roles: { staff: ROLE_ACCESS, hr: ROLE_ACCESS } },
    fields: [
        { id: 'fld_name', key: 'name', type: 'text', label: 'Name' },
        { id: 'fld_band', key: 'salary_band', type: 'select', label: 'Salary band', options: ['A', 'B', 'C'], access: { read: ['hr'] } },
        { id: 'fld_bandx', key: 'band_label', type: 'computed', label: 'Band label', computed: { stored: true, expr: 'salary_band' } },
    ],
};
const MODEL = { tables: [EMPLOYEES] };
const APP = { id: 'app-1', userId: 'u-owner', organizationId: 'org-1' };

const deps = {
    targetFor: async (app, model, table, who) => ({
        table: { id: table.id, name: table.name },
        tableMeta: table,
        accessFilter: compileAccessFilter(table, who.role, { id: 'u-1' }, 'read', { dialect: 'sqlite' }),
        dialect: 'sqlite',
        columns: ['name', 'salary_band', 'band_label'],
        query: async () => [],
    }),
};

test('a column hidden from the step role is not in the tool or the prompt', async () => {
    const out = await buildTableLookupTools(APP, MODEL, { lookupTables: ['tbl_emp'] }, { role: 'staff', user: { id: 'u-1' } }, deps);
    const text = JSON.stringify(out.tools[0].def) + out.promptLine;
    assert.ok(text.includes('name'), 'the readable column is described');
    for (const leak of ['salary_band', 'Salary band', 'A|B|C', 'band_label']) {
        assert.ok(!text.includes(leak), `${leak} must not be described`);
    }
});

test('a role that may read the column still gets it described', async () => {
    const out = await buildTableLookupTools(APP, MODEL, { lookupTables: ['tbl_emp'] }, { role: 'hr', user: { id: 'u-1' } }, deps);
    assert.ok(out.promptLine.includes('salary_band "Salary band" (select: A|B|C)'));
});
