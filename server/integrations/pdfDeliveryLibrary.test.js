'use strict';
/**
 * Replay: a PDF made from a designed document in one chat (document_download), saved to Documents, opened again with
 * Edit, and asked to change a date and a price. Before: the new chat saw a plain PDF, so it was told to use
 * replace_text (refused: a browser draws every glyph on its own), then to make the pages again as a document and
 * replace_pages them in (refused), and document_download of that document was refused too because the document held
 * that PDF: 15 steps, 3 failed, and the PDF did not change. Now the card of the Documents file names the document it
 * was made from, the files list says to change that document, and its delivery is the file's next version in
 * Documents (./pdfDeliveryLibrary.mts).
 *
 * Run: cd server && node --test integrations/pdfDeliveryLibrary.test.js
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { askAboutLibraryFile } = require('../usecases/files/libraryFileChat.mts');
const { collectChatFiles } = require('../core/documents/chatFiles.mts');
const { filesManifest } = require('../core/documents/chatFilesPrompt.mts');
const { createOfficeTurnFiles } = require('../core/documents/officeFileVersions.mts');
const { createDocumentGuard } = require('./builtFileGuard.mts');
const { deliverDocumentPdf } = require('./documentPdfDelivery.mts');

const NAME = 'Offerte 2026-0412 (opmaak).pdf';
const DOC_ID = 'doc-offerte';
const LIB_KEY = 'users/lid/library/lib-1/v1-0a1b.pdf';

/** Chat A: the PDF document_download made from the designed document. */
const CHAT_A = [
    { id: 'm1', role: 'user', content: 'Maak er een nette offerte van' },
    { id: 'm2', role: 'assistant', files: [{ kind: 'pdf', name: NAME, source: 'document_download', documentId: DOC_ID, officeOf: { name: NAME, version: 1, storageKey: 'users/lid/documents/1_offerte.pdf', format: 'pdf', built: { documentId: DOC_ID, fingerprint: 'fp-made' } } }] },
];

/** The Documents file saved from chat A, as the library answers it. */
const VIEW = {
    document: { id: 'lib-1', name: 'Offerte 2026-0412 (opmaak)', file: { format: 'pdf', version: 1, size: 60, origin: { kind: 'conversation', conversationId: 'chat-a', line: NAME } } },
    versions: [{ version: 1, by: 'conversation', conversationId: 'chat-a', chatVersion: 1, storageKey: LIB_KEY, url: '/api/studio-documents/lib-1/file/download?version=1', format: 'pdf', size: 60 }],
    canEdit: true,
};

async function openWithEdit(fingerprintNow) {
    const rows = [];
    await askAboutLibraryFile({ documentId: 'lib-1', userId: 'lid' }, {
        readMessages: async (id) => (id === 'chat-a' ? CHAT_A : []),
        appendRow: async (_c, _u, row) => { rows.push(row); },
        files: { getFile: async () => VIEW, keepBlank: async () => undefined },
        createConversation: async () => 'chat-b',
        conversationTitle: async () => null,
        mayAddToProject: async () => true,
        documentFingerprint: async (id) => (id === DOC_ID ? fingerprintNow : null),
        storage: {},
        limits: { maxFileBytes: 0, maxVersions: 20 },
    });
    return rows[0];
}

function deliveryDeps(w) {
    return {
        render: async () => ({ buffer: Buffer.from('%PDF-new'), inspected: null }),
        pdfFacts: async () => ({ pages: 2, pageChars: [1500, 600] }),
        pages: async () => [],
        sourcePages: async () => null,
        language: async () => 'nl',
        recognise: async () => { w.recognised += 1; return { name: NAME, storageKey: LIB_KEY }; },
        saveSettings: async () => undefined,
        sourceText: async () => null,
        documentText: () => 'Geldig tot: 31 december 2026. Kabel 5x6 € 6,80',
        fingerprint: async () => 'fp-edited',
        fileName: (raw) => `${String(raw)}.pdf`,
        storage: { isAvailable: () => true, buildKey: (u, f, n) => `users/${u}/${f}/${n}`, uploadFile: async (k) => { w.uploads.push(k); }, uploadSealedFile: async (k) => { w.uploads.push(k); }, buildProxyUrl: (k) => `/api/storage/file/${k}` },
        limits: () => ({ maxRenders: 3, maxFactChars: 100_000, maxVersions: 20 }),
        stamp: () => 's',
        writeVersion: async (input) => {
            w.written.push(input);
            return { key: 'users/lid/library/lib-1/v2-9f9f.pdf', url: '/api/studio-documents/lib-1/file/download?version=2', library: { documentId: 'lib-1', version: 2 } };
        },
    };
}

test('a PDF saved from the chat that made it from a document, opened with Edit: its date and price change in that document, delivered as its next version', async () => {
    const row = await openWithEdit('fp-made');
    assert.deepEqual(row.files[0].officeOf.built, { documentId: DOC_ID, fingerprint: 'fp-made' }, 'the card names the document the PDF was made from');
    assert.match(row.content, /made from document doc-offerte/);

    // Chat B: what the model reads about the file.
    const chatFiles = collectChatFiles([row], 'lid', { trusted: true });
    const list = filesManifest(chatFiles);
    assert.match(list, /it was made from document doc-offerte; document_read it, document_edit, then document_download "pdf": that is its next version/, list);
    assert.doesNotMatch(list, /replace_text \{find/, 'no in-place text change for glyph-by-glyph text');
    assert.doesNotMatch(list, /replace_pages \{pages/, 'no page rebuild');

    // A rebuild from the PDF is steered to the document.
    const ctx = { userId: 'lid', conversationId: 'chat-b', chatFiles, officeFiles: createOfficeTurnFiles(() => []), renders: new Map() };
    const rebuild = await createDocumentGuard({ basedOn: NAME, docType: 'quote' }, ctx, { made: () => [], basedOnName: async () => null });
    assert.equal(rebuild?.steer, 'existing_document');

    // document_edit happened; document_download is the next version of the Documents file, not a refusal or a second PDF.
    const w = { recognised: 0, uploads: [], written: [] };
    const out = await deliverDocumentPdf({ id: DOC_ID, name: 'Offerte 2026-0412', docType: 'quote', bodyHtml: '<p>x</p>', settings: {} }, {}, ctx, deliveryDeps(w));
    assert.equal(out.error, undefined, out.error);
    assert.equal(out.success, true);
    assert.deepEqual(out.pdf, { name: NAME, pages: 2, size: 8, version: 2 });
    assert.equal(w.recognised, 0, 'the document is not matched against its own PDF');
    assert.deepEqual(w.uploads, [], 'no second PDF in the chat\'s own storage');
    assert.equal(w.written.length, 1);
    assert.deepEqual([w.written[0].sourceKey, w.written[0].by, w.written[0].format, w.written[0].conversationId, w.written[0].name], [LIB_KEY, 'edit', 'pdf', 'chat-b', NAME]);
    assert.deepEqual(out.file.officeOf.library, { documentId: 'lib-1' });
    assert.deepEqual(out.file.officeOf.built.documentId, DOC_ID, 'the new version still names its document');
    assert.deepEqual(ctx.officeFiles.versions.map((v) => [v.name, v.version]), [[NAME, 2]], 'the turn knows version 2');

    // A second delivery in the same turn (a repair) is stored again under the same number.
    const again = await deliverDocumentPdf({ id: DOC_ID, name: 'Offerte 2026-0412', docType: 'quote', bodyHtml: '<p>y</p>', settings: {} }, {}, ctx, { ...deliveryDeps(w), fingerprint: async () => 'fp-edited-2' });
    assert.equal(again.success, true);
    assert.equal(w.written[1].replaceVersion, 2);
});

test('the document changed since the PDF was made: the card names no document (rendering it would bring in other changes)', async () => {
    const row = await openWithEdit('fp-changed-since');
    assert.equal(row.files[0].officeOf.built, undefined);
    assert.doesNotMatch(row.content, /made from document/);
});
