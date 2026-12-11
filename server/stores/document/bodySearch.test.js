// @typecheck
/**
 * stores/document/bodySearch.mts: the search inside document bodies. Pinned:
 * the excerpt comes from the text, not the markup; a body that will not open
 * is skipped, not fatal; only an excerpt leaves the module.
 * Meeting notes (stores/transcription/contentSearch.mts) the same way.
 *
 * Run: cd server && node --test stores/document/bodySearch.test.js
 */

'use strict';

const test = require('node:test');
const assert = require('node:assert');
const { bodyText, makeBodySearch } = require('./bodySearch.mts');
const { createContentSearch, matchNote } = require('../transcription/contentSearch.mts');

test('bodyText drops the markup and keeps the words', () => {
    assert.strictEqual(bodyText('<p>The <b>okapi</b>&nbsp;stays &amp; eats</p>').trim(), 'The  okapi  stays & eats');
    assert.strictEqual(bodyText(null), '');
});

test('a sealed body that will not open is skipped; the rest answer with an excerpt only', async () => {
    /** @type {unknown[][]} */
    const seen = [];
    const { searchDocumentBodies } = makeBodySearch({
        initDB: async () => undefined,
        getAll: async (_sql, params) => {
            seen.push(params);
            return [
                { id: 'a', name: 'Lease', doc_type: 'letter', body_html: '<p>The okapi stays in the east wing.</p>', project_id: 'p1', updated_at: 'x' },
                { id: 'b', name: 'Sealed', doc_type: 'letter', body_html: '{"sealed":true}' },
                { id: 'c', name: 'Other', doc_type: 'letter', body_html: '<p>Nothing here.</p>' },
            ];
        },
        openRow: async (row) => { if (row.id === 'b') throw new Error('locked'); return row; },
        accessSql: () => 'TRUE',
        sheetDocType: 'sheet',
    });
    const { hits, scanned, truncated } = await searchDocumentBodies('u1', 'OKAPI');
    assert.deepStrictEqual(hits, [{ id: 'a', name: 'Lease', snippet: 'The okapi stays in the east wing.', docType: 'letter', projectId: 'p1', updatedAt: 'x' }]);
    assert.strictEqual(scanned, 3);
    assert.strictEqual(truncated, false);
    assert.strictEqual(seen[0][1], 'u1', 'the reader is $2, where the library read rule looks');
    assert.deepStrictEqual(await searchDocumentBodies('u1', '  '), { hits: [], scanned: 0, truncated: false });
});

test('a meeting is found by its title, its notes or its transcript, in that order', async () => {
    assert.deepStrictEqual(matchNote({ title: 'Okapi sync' }, 'okapi'), { snippet: null, matchIn: 'title' });
    assert.strictEqual(matchNote({ title: 'Sync', summary: 'About the okapi.' }, 'okapi')?.matchIn, 'notes');
    assert.strictEqual(matchNote({ title: 'Sync', summary: '', full_text: 'we fed the okapi' }, 'okapi')?.matchIn, 'transcript');
    assert.strictEqual(matchNote({ title: 'Sync' }, 'okapi'), null);
    const { searchTranscriptions } = createContentSearch({
        initDB: async () => undefined,
        getAll: async () => [{ id: 'm1', title: 'Sync', full_text: 'env', project_id: 'p1' }, { id: 'm2', title: 'Okapi day' }],
        readAclClauses: () => ({ clauses: ['TRUE'], params: [] }),
        transcriptCrypto: {
            resolveForRows: async () => null,
            ctxForRow: () => null,
            decryptRow: (row) => { if (row.id === 'm1') throw new Error('locked'); return row; },
            decryptListColumns: (row) => row,
        },
    });
    const { hits } = await searchTranscriptions('u1', 'okapi');
    assert.deepStrictEqual(hits.map((h) => [h.id, h.matchIn]), [['m2', 'title']], 'a note that will not open is searched by its title only');
});
