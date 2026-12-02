'use strict';
/**
 * core/documents/chatFileVersion.mts: the fingerprint that says whether the Documents copy of a chat file was
 * changed since the file was built. Injected stores, no database.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { documentFingerprint, withBuiltVersion } = require('./chatFileVersion.mts');

/** A workbook whose cells are in `tables` (table id → cells). */
function workbook(tables, tabs = [{ id: 't1', name: 'Sales', datatableId: 'd1' }], charts = []) {
    const doc = { id: 'w', userId: 'u1', docType: 'spreadsheet', name: 'Q3', settings: { sheet: { tabs, charts } } };
    const deps = { readSheet: async (_owner, table) => ({ cells: tables[table] || {} }), tabsOf: (d) => d.settings.sheet.tabs, contentHash: () => 'unused' };
    return { doc, deps };
}

test('a workbook has the same fingerprint until a cell, a tab or a chart changes; renaming the document is no change', async () => {
    const base = workbook({ d1: { A1: 'Naam', B1: '10' } });
    const fp = await documentFingerprint(base.doc, base.deps);
    assert.strictEqual(await documentFingerprint({ ...base.doc, name: 'Another name' }, base.deps), fp, 'the document name is not content');
    assert.strictEqual(await documentFingerprint(base.doc, { ...base.deps, readSheet: async () => ({ cells: { B1: '10', A1: 'Naam' } }) }), fp, 'cell order is not content');
    const edited = workbook({ d1: { A1: 'Naam', B1: '11' } });
    assert.notStrictEqual(await documentFingerprint(edited.doc, edited.deps), fp, 'a cell');
    const renamedTab = workbook({ d1: { A1: 'Naam', B1: '10' } }, [{ id: 't1', name: 'Totals', datatableId: 'd1' }]);
    assert.notStrictEqual(await documentFingerprint(renamedTab.doc, renamedTab.deps), fp, 'a tab name');
    const extraTab = workbook({ d1: { A1: 'Naam', B1: '10' }, d2: {} }, [{ id: 't1', name: 'Sales', datatableId: 'd1' }, { id: 't2', name: 'More', datatableId: 'd2' }]);
    assert.notStrictEqual(await documentFingerprint(extraTab.doc, extraTab.deps), fp, 'a new tab');
    const charted = workbook({ d1: { A1: 'Naam', B1: '10' } }, undefined, [{ type: 'bar' }]);
    assert.notStrictEqual(await documentFingerprint(charted.doc, charted.deps), fp, 'a chart');
});

test('any other document is fingerprinted by the content hash of the store', async () => {
    const doc = { id: 'p', docType: 'page' };
    assert.strictEqual(await documentFingerprint(doc, { contentHash: (d) => `hash-of-${d.id}` }), 'hash-of-p');
});

test('a card with a copy in Documents gets the fingerprint; no copy, no reader, or a copy that cannot be read leaves the result alone', async () => {
    const warnings = [];
    const deps = { getDocument: async (id) => (id === 'doc1' ? { id } : null), fingerprint: async (d) => `fp-${d.id}`, warn: (m) => warnings.push(m) };
    const result = { success: true, file: { name: 'a.xlsx', documentId: 'doc1' } };
    assert.strictEqual(await withBuiltVersion(result, 'u1', deps), result);
    assert.strictEqual(result.file.builtVersion, 'fp-doc1');

    for (const plain of [{ success: true, file: { name: 'a.xlsx' } }, { error: 'no' }, { success: true }, null]) {
        assert.strictEqual(await withBuiltVersion(plain, 'u1', deps), plain);
    }
    const stranger = { file: { documentId: 'doc2' } };
    await withBuiltVersion(stranger, 'u1', deps);
    assert.strictEqual(stranger.file.builtVersion, undefined, 'not readable by this person');
    const broken = { file: { documentId: 'doc1' } };
    await withBuiltVersion(broken, 'u1', { ...deps, fingerprint: async () => { throw new Error('db down'); } });
    assert.deepStrictEqual([broken.file.builtVersion, warnings.length], [undefined, 1]);
});
