// @typecheck
/**
 * A Word or Excel file the chat built, kept in Documents (./officeFileLibrary.mts): a Word file as a page, a workbook
 * as a spreadsheet for who has spreadsheets, and never a failure of the file itself.
 *
 * Run: cd server && node --test core/documents/officeFileLibrary.test.js
 */

'use strict';

const test = require('node:test');
const assert = require('node:assert');
const { keepOfficeFileInLibrary } = require('./officeFileLibrary.mts');

function deps(/** @type {Record<string, unknown>} */ over = {}) {
    const seen = { created: /** @type {any[]} */ ([]), imported: /** @type {any[]} */ ([]), warned: /** @type {string[]} */ ([]) };
    return {
        seen,
        deps: {
            parseAsPage: async () => ({ html: '<h1>Offerte</h1><table><tr><td>Ontwerp</td></tr></table>' }),
            createDocument: async (/** @type {any} */ input) => { seen.created.push(input); return { id: 'doc-1', name: input.name }; },
            maxHtmlBytes: 1000,
            importWorkbook: async (/** @type {any} */ input) => { seen.imported.push(input); return { documentId: 'sheet-1', name: 'Begroting' }; },
            sheetsAvailable: async () => true,
            warn: (/** @type {string} */ m) => { seen.warned.push(m); },
            ...over,
        },
    };
}
const file = (/** @type {Record<string, unknown>} */ over = {}) => /** @type {any} */ ({ kind: 'word', userId: 'u1', session: { isAuthenticated: true }, buffer: Buffer.from('x'), filename: 'Offerte-website.docx', contentType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', ...over });

test('a Word file becomes a private page of its owner, named after its title, with the file\'s own content', async () => {
    const { deps: d, seen } = deps();
    const kept = await keepOfficeFileInLibrary(file({ title: 'Offerte website' }), d);
    assert.deepStrictEqual(kept, { documentId: 'doc-1', name: 'Offerte website', url: '/app/studio/documents/doc-1' });
    const made = seen.created[0];
    assert.deepStrictEqual([made.userId, made.docType, made.visibility, made.name], ['u1', 'page', 'private', 'Offerte website']);
    assert.match(made.bodyHtml, /<table>/);
    assert.strictEqual(made.settings.generatedFrom.source, 'create_word_document');
    assert.strictEqual((await keepOfficeFileInLibrary(file(), d))?.name, 'Offerte-website', 'without a title: the file name without its extension');
});

test('a workbook becomes a spreadsheet for who has spreadsheets, and stays a download for who has not', async () => {
    const { deps: d, seen } = deps();
    const kept = await keepOfficeFileInLibrary(file({ kind: 'spreadsheet', filename: 'Begroting.xlsx' }), d);
    assert.deepStrictEqual(kept, { documentId: 'sheet-1', name: 'Begroting', url: '/app/studio/documents/sheet-1' });
    assert.deepStrictEqual([seen.imported[0].userId, seen.imported[0].fileName], ['u1', 'Begroting.xlsx']);
    const without = deps({ sheetsAvailable: async () => false });
    assert.strictEqual(await keepOfficeFileInLibrary(file({ kind: 'spreadsheet' }), without.deps), null);
    assert.strictEqual(without.seen.imported.length, 0);
    assert.strictEqual(await keepOfficeFileInLibrary(file({ kind: 'spreadsheet', session: null }), d), null, 'no session, no check');
});

test('a file that cannot be read, a store that refuses, another kind: no document, the reason in the log, never a throw', async () => {
    const unreadable = deps({ parseAsPage: async () => ({ problem: 'unreadable' }) });
    assert.strictEqual(await keepOfficeFileInLibrary(file(), unreadable.deps), null);
    assert.strictEqual(unreadable.seen.created.length, 0);
    const refused = deps({ createDocument: async () => { throw new Error('quota'); } });
    assert.strictEqual(await keepOfficeFileInLibrary(file(), refused.deps), null);
    assert.match(refused.seen.warned[0], /word file could not be kept in Documents: quota/);
    assert.strictEqual(await keepOfficeFileInLibrary(file({ kind: 'presentation' }), deps().deps), null);
});
