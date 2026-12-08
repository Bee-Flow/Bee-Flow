/**
 * describeGrantedTable on a table with column rights: the tool description lists
 * only the columns the asker's role may read. A field hidden from the role (its
 * key, label, type and select options) and a computed field that reads it stay
 * out, and a grant whose columns are all hidden is a refusal.
 *
 * Run: cd server && node --require ./testUtils/registerFeatures.js --test core/tools/datatableToolDefs.columnRights.test.js
 */

const { test } = require('node:test');
const assert = require('node:assert');

const { describeGrantedTable, toolDefinitionFor } = require('./datatableToolDefs');
const { compileAccessFilter } = require('../dataEngine/accessFilter');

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
const KEYS = ['name', 'salary_band', 'band_label'];

function depsFor(role) {
    return {
        appTableTargetForAsker: async () => ({
            table: { id: 'app-1/tbl_emp', name: EMPLOYEES.name, description: '' },
            target: {
                table: { id: 'app-1/tbl_emp', name: EMPLOYEES.name },
                tableMeta: EMPLOYEES,
                accessFilter: compileAccessFilter(EMPLOYEES, role, { id: 'u-1' }, 'read', { dialect: 'sqlite' }),
                dialect: 'sqlite',
                columns: [...KEYS],
                query: async () => [],
            },
            orgId: 'org-1',
        }),
    };
}

const ASKER = { userId: 'u-1' };

test('a column hidden from the role is not described to the model', async () => {
    const r = await describeGrantedTable('app-1/tbl_emp', { scope: 'all', columns: '*' }, ASKER, depsFor('staff'));
    assert.ok(r.table, 'the table is offered');
    assert.deepStrictEqual(r.table.columns.map((c) => c.key), ['name']);
    const text = JSON.stringify(toolDefinitionFor([r.table]));
    assert.ok(!text.includes('salary_band'), 'hidden key absent');
    assert.ok(!text.includes('Salary band'), 'hidden label absent');
    assert.ok(!text.includes('band_label'), 'computed field reading a hidden field absent');
});

test('a role that may read the column still sees it', async () => {
    const r = await describeGrantedTable('app-1/tbl_emp', { scope: 'all', columns: '*' }, ASKER, depsFor('hr'));
    const band = r.table.columns.find((c) => c.key === 'salary_band');
    assert.ok(band, 'salary_band described');
    assert.deepStrictEqual(band.options, ['A', 'B', 'C']);
});

test('a grant whose every column is hidden from the role is refused', async () => {
    const r = await describeGrantedTable('app-1/tbl_emp', { scope: 'all', columns: ['salary_band'] }, ASKER, depsFor('staff'));
    assert.deepStrictEqual(r, { refused: true });
});
