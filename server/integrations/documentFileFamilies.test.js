// @typecheck noImplicitAny
/**
 * An incognito chat stores nothing of itself: the deck tool is told not to keep a copy in Documents (the Word and
 * Excel tools get the flag through officeFileDelivery, see its test).
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');

const { withoutLibraryCopy } = require('./documentFileFamilies.mts');

test('an incognito turn switches the deck\'s copy in Documents off, whatever the model asked', () => {
    const args = { title: 'Pitch', saveToLibrary: true };
    assert.deepEqual(withoutLibraryCopy(args, { incognito: true }), { title: 'Pitch', saveToLibrary: false });
    assert.deepEqual(withoutLibraryCopy({ title: 'Pitch' }, { incognito: true }), { title: 'Pitch', saveToLibrary: false });
    assert.equal(args.saveToLibrary, true, 'the arguments are not changed in place');
    assert.deepEqual(withoutLibraryCopy({ title: 'Pitch', saveToLibrary: false }, {}), { title: 'Pitch', saveToLibrary: true }, 'outside incognito the copy is always kept');
});

test('any other turn keeps the arguments as they are', () => {
    const args = { title: 'Pitch' };
    for (const context of [{}, { incognito: false }, { incognito: undefined }]) assert.equal(withoutLibraryCopy(args, context), args);
});

const { makeSwaps } = require('../testUtils/swaps');
const officeFileDelivery = require('./officeFileDelivery');
const { executeOfficeFile } = require('./documentFileFamilies.mts');

test('the Word and Excel tools are told whether the turn is incognito, and the card gets no fingerprint without a copy', async () => {
    const { swap, restore } = makeSwaps();
    /** @type {any[]} */
    const seen = [];
    swap(officeFileDelivery, 'executeOfficeFileTool', async (/** @type {string} */ name, /** @type {unknown} */ _args, /** @type {any} */ ctx) => { seen.push([name, ctx.incognito]); return { success: true, file: { name: 'a.xlsx' } }; });
    try {
        const session = /** @type {any} */ ({ user: { id: 'u1' } });
        const result = await executeOfficeFile('create_spreadsheet', {}, { userId: 'u1', session, incognito: true });
        await executeOfficeFile('create_word_document', {}, { userId: 'u1', session });
        assert.deepEqual(seen, [['create_spreadsheet', true], ['create_word_document', false]]);
        assert.deepEqual(result, { success: true, file: { name: 'a.xlsx' } });
    } finally { restore(); }
});
