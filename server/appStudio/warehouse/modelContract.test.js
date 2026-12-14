/**
 * A model table's columns and the AI and the check before publication: a recipe column that carries
 * a personal raw column (through any number of steps, under any name) is masked and guarded like the
 * column itself (personalKeys.mts, maskedReadGuard.mts), and a recipe that newly reads a raw table or
 * newly brings a personal column to the roles that read the table is a line of the access contract
 * (modelContract.mts, goLive/accessContract.mts).
 *
 * Run: cd server && NODE_ENV=test node --require ./testUtils/registerFeatures.js --test appStudio/warehouse/modelContract.test.js
 */

const test = require('node:test');
const assert = require('node:assert');

const { personalFieldsOf } = require('./personalKeys.mts');
const { tableReadRefusal } = require('./maskedReadGuard.mts');
const { buildAccessContract, compareContracts } = require('../goLive/accessContract.mts');
require('../goLive/reachInputs.mts');

const RAW = {
    id: 'tbl_raw001', key: 'contacts_raw', name: 'Contacts (raw)', layer: 'raw', subjectFields: ['customer'],
    access: { default: 'owner', roles: {}, rowFilters: {} },
    fields: [{ id: 'f1', key: 'customer', type: 'text' }, { id: 'f2', key: 'email', type: 'text' }, { id: 'f3', key: 'amount', type: 'number' }, { id: 'f4', key: 'tier', type: 'text' }],
};
const modelTable = (steps, fields, access = { default: 'role', roles: { staff: { read: 'all' } }, rowFilters: {} }) => ({ id: 'tbl_mod001', key: 'contacts', name: 'Contacts', layer: 'model', access, recipe: { steps }, fields });
const STEPS = [{ from: RAW.id }, { derive: { who: "coalesce(customer, '-')" } }, { derive: { label: "coalesce(who, '')", twice: 'amount * 2' } }];
const TABLE = modelTable(STEPS, [{ key: 'label', type: 'text' }, { key: 'twice', type: 'number' }, { key: 'tier', type: 'text' }]);
const MODEL = { modelVersion: 2, roles: [{ key: 'staff' }], tables: [RAW, TABLE] };

test('a recipe column carrying a personal raw column, after two steps and a rename, is personal and guarded', async () => {
    const kinds = personalFieldsOf(MODEL, TABLE);
    assert.equal(kinds.label, 'subject', 'label reads who, which reads customer');
    assert.equal(kinds.twice, undefined);
    assert.equal(kinds.tier, undefined);
    const draft = { dataModel: MODEL };
    for (const reads of [{ filter: [{ field: 'label', op: 'eq', value: 'x' }] }, { sort: { field: 'label', dir: 'asc' } }, { search: { fields: ['label'], value: 'x' } }]) {
        const refused = await tableReadRefusal(draft, MODEL, TABLE, reads);
        assert.equal(refused?.code, 'masked_column', JSON.stringify(reads));
    }
    assert.equal(await tableReadRefusal(draft, MODEL, TABLE, { filter: [{ field: 'tier', op: 'eq', value: 'x' }] }), null);
});

test('a recipe that newly brings a raw or personal column to the roles that read it is a line of the check', () => {
    const before = modelTable([{ from: RAW.id }], [{ key: 'tier', type: 'text' }]);
    const after = modelTable([{ from: RAW.id }], [{ key: 'tier', type: 'text' }, { key: 'email', type: 'text' }]);
    const lines = compareContracts(buildAccessContract({}, { ...MODEL, tables: [RAW, before] }), buildAccessContract({}, { ...MODEL, tables: [RAW, after] }));
    const ours = lines.filter((l) => l.code.startsWith('model_reads'));
    assert.deepEqual(ours.map((l) => l.code), ['model_reads_personal']);
    assert.match(ours[0].text, /brings the personal column “email” of “Contacts \(raw\)”/);
    // A model table no role reads asks nothing; giving a role access is the contract's own line.
    const owners = (t) => ({ ...t, access: { default: 'role', roles: {}, rowFilters: {} } });
    assert.deepEqual(compareContracts(buildAccessContract({}, { ...MODEL, tables: [RAW, owners(before)] }), buildAccessContract({}, { ...MODEL, tables: [RAW, owners(after)] })).filter((l) => l.code.startsWith('model_reads')), []);
    const widened = compareContracts(buildAccessContract({}, { ...MODEL, tables: [RAW, owners(before)] }), buildAccessContract({}, { ...MODEL, tables: [RAW, before] }));
    assert.ok(widened.some((l) => l.direction === 'weaker' && l.role === 'staff'), JSON.stringify(widened.map((l) => l.code)));
});
