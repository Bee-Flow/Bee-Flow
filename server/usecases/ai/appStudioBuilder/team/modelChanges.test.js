'use strict';
/**
 * What the data model agent of a team run changed (./modelChanges.mts), and the files of the code
 * agent put back when its work did not land (./codeRestore.mts).
 * Run: cd server && node --require ./testUtils/registerFeatures.js --test usecases/ai/appStudioBuilder/team/modelChanges.test.js
 */

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { modelChanges, contractLines, touchedTables } = require('./modelChanges.mts');
const { keepCode, putCodeBack } = require('./codeRestore.mts');

const BEFORE = { tables: [
    { id: 'tbl_1', key: 'orders', fields: [{ id: 'f1', key: 'title' }, { id: 'f2', key: 'total' }] },
    { id: 'tbl_2', key: 'clients', fields: [{ id: 'f3', key: 'name' }] },
    { id: 'tbl_3', key: 'old_notes', fields: [] },
] };

test('a table or field with the same id and another name is a rename, not a removal and an addition', () => {
    const after = { tables: [
        { id: 'tbl_1', key: 'sales_orders', fields: [{ id: 'f1', key: 'subject' }, { id: 'f9', key: 'due' }] },
        { id: 'tbl_2', key: 'clients', fields: [{ id: 'f3', key: 'name' }] },
        { id: 'tbl_4', key: 'invoices', fields: [{ id: 'f5', key: 'number' }] },
    ] };
    const changes = modelChanges(BEFORE, after);
    assert.deepEqual(changes.tablesRenamed, [{ from: 'orders', to: 'sales_orders' }]);
    assert.deepEqual(changes.fieldsRenamed, [{ table: 'sales_orders', from: 'title', to: 'subject' }]);
    assert.deepEqual(changes.fieldsRemoved, [{ table: 'sales_orders', field: 'total' }]);
    assert.deepEqual(changes.fieldsAdded, [{ table: 'sales_orders', field: 'due' }]);
    assert.deepEqual([changes.tablesAdded, changes.tablesRemoved], [['invoices'], ['old_notes']]);
    // The other agents read what no longer has the name their plan uses; an addition breaks nobody.
    assert.deepEqual(contractLines(changes), [
        'The table "orders" is now called "sales_orders".',
        'The table "old_notes" was removed.',
        'The field "title" of the table "sales_orders" is now called "subject".',
        'The field "total" of the table "sales_orders" was removed.',
    ]);
    // What stays in the app when the agent did not finish: every table it made or changed, once.
    assert.deepEqual(touchedTables(changes), ['invoices', 'sales_orders']);
});

test('nothing changed, and a model that cannot be read, say nothing', () => {
    assert.deepEqual(contractLines(modelChanges(BEFORE, BEFORE)), []);
    assert.deepEqual(touchedTables(modelChanges(BEFORE, structuredClone(BEFORE))), []);
    assert.deepEqual(touchedTables(modelChanges(null, null)), []);
    // Tables without ids are matched by their key: a new key is then a new table.
    assert.deepEqual(modelChanges({ tables: [{ key: 'a', fields: [] }] }, { tables: [{ key: 'b', fields: [] }] }).tablesAdded, ['b']);
});

/** The files of one app in memory, with the calls that wrote. */
function memoryCode(files) {
    const tree = new Map(Object.entries(files));
    const writes = [];
    return {
        tree, writes,
        listFiles: async () => [...tree.keys()].map((path) => ({ path })),
        readFile: async (_appId, path) => (tree.has(path) ? { text: tree.get(path) } : null),
        writeFile: async (input) => { writes.push(['write', input.path, input.origin, input.userId]); tree.set(input.path, input.text); },
        deleteFile: async (_appId, path) => { writes.push(['delete', path]); tree.delete(path); },
    };
}

test('the code is put back whole: an added file goes, a changed and a removed one are as they were, an untouched one is not written', async () => {
    const store = memoryCode({ 'lib/sum.ts': 'export const one = 1;\n', 'components/A/index.tsx': 'A1', 'components/B/index.tsx': 'B1' });
    const kept = await keepCode('app_1', store);
    // The agent at work: it changes a file, removes one and adds one.
    store.tree.set('components/A/index.tsx', 'A2 half done');
    store.tree.delete('components/B/index.tsx');
    store.tree.set('components/New/index.tsx', 'new');
    const back = await putCodeBack(kept, { orgId: 'org_1', userId: 'u_1' });
    assert.deepEqual(Object.fromEntries(store.tree), { 'lib/sum.ts': 'export const one = 1;\n', 'components/A/index.tsx': 'A1', 'components/B/index.tsx': 'B1' });
    assert.deepEqual(back.sort(), ['components/A/index.tsx', 'components/B/index.tsx', 'components/New/index.tsx']);
    assert.deepEqual(store.writes, [['delete', 'components/New/index.tsx'], ['write', 'components/A/index.tsx', 'ai', 'u_1'], ['write', 'components/B/index.tsx', 'ai', 'u_1']]);
    // Nothing to put back: nothing is written.
    store.writes.length = 0;
    assert.deepEqual(await putCodeBack(kept, { orgId: 'org_1', userId: 'u_1' }), []);
    assert.deepEqual(store.writes, []);
});
