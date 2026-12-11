'use strict';
/**
 * D11: a designed document made without `basedOn` in a chat that holds the person's files gets its source
 * recognised from its facts (integrations/documentSourceGuess.mts) and stored as an explicit one at PDF delivery
 * (integrations/documentPdfDelivery.mts): recognised, ambiguous between two files (nothing set), no upload (nothing
 * set), an explicit basedOn wins (nothing guessed).
 *
 * Run: cd server && node --test integrations/documentSourceGuess.test.js
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { recogniseSource, recogniseBasedOn } = require('./documentSourceGuess.mts');
const { deliverDocumentPdf } = require('./documentPdfDelivery.mts');
const { createOfficeTurnFiles } = require('../core/documents/officeFileVersions.mts');
const { collectChatFiles } = require('../core/documents/chatFiles.mts');

const OFFER = 'Offerte OF-2026-118\nDatum 12-11-2026\nJan Visser\nGroepenkast vervangen € 1.240,00\nAardlekschakelaar € 210,50\nTotaal incl. btw € 1.975,30\nIBAN NL91ABNA0417164300';
const OTHER = 'Factuur 2026-044\nDatum 03-02-2026\nPiet de Boer\nOnderhoud cv-ketel € 145,00\nTotaal € 175,45';
const DOC_TEXT = 'Offerte OF-2026-118 voor Jan Visser, 12-11-2026. Groepenkast vervangen € 1.240,00; aardlekschakelaar € 210,50. Totaal incl. btw € 1.975,30. Betaal op NL91ABNA0417164300.';

test('the file whose facts the document holds is recognised; two files that both fit, or none, give nothing', () => {
    assert.deepEqual(recogniseSource(DOC_TEXT, [{ file: 'Offerte.pdf', text: OFFER }, { file: 'Factuur.pdf', text: OTHER }])?.file, 'Offerte.pdf');
    assert.equal(recogniseSource(DOC_TEXT, [{ file: 'Offerte.pdf', text: OFFER }, { file: 'Offerte kopie.pdf', text: OFFER }]), null, 'ambiguous');
    assert.equal(recogniseSource(DOC_TEXT, [{ file: 'Factuur.pdf', text: OTHER }]), null, 'no file shares its facts');
    assert.equal(recogniseSource(DOC_TEXT, []), null, 'no upload');
});

test('over the chat\'s files: the person\'s own uploads, never a PDF the chat made', async () => {
    const upload = (name, key) => ({ name, type: 'application/pdf', storageKey: key, format: 'pdf', extractedText: 'x', read: { state: 'read' } });
    const made = { kind: 'pdf', name: 'Offerte nieuw.pdf', officeOf: { name: 'Offerte nieuw.pdf', version: 1, storageKey: 'users/u1/documents/n.pdf', format: 'pdf', built: { documentId: 'd', fingerprint: 'f' } } };
    const chatFiles = collectChatFiles([{ role: 'user', attachments: [upload('Offerte.pdf', 'users/u1/uploads/o.pdf'), upload('Theirs.pdf', 'users/u2/uploads/t.pdf')] }, { role: 'assistant', files: [made] }], 'u1');
    const read = [];
    const texts = { 'Offerte.pdf': OFFER, 'Offerte nieuw.pdf': OFFER, 'Theirs.pdf': OFFER };
    const basedOn = await recogniseBasedOn(DOC_TEXT, { userId: 'u1', chatFiles }, { readText: async (f) => { read.push(f.name); return texts[f.name]; } });
    assert.deepEqual(read, ['Offerte.pdf'], 'not the made PDF, not another person\'s file');
    assert.deepEqual(basedOn, { name: 'Offerte.pdf', version: 1, storageKey: 'users/u1/uploads/o.pdf' });
    assert.equal(await recogniseBasedOn(DOC_TEXT, { userId: 'u1', chatFiles: [] }, { readText: async () => OFFER }), null, 'no upload');
});

function world(recognised) {
    const w = { saved: null, recogniseCalls: 0 };
    w.deps = {
        render: async () => ({ buffer: Buffer.from('%PDF-1'), inspected: null }),
        pdfFacts: async () => ({ pages: 1, pageChars: [1500] }),
        pages: async () => [],
        sourcePages: async () => null,
        language: async () => 'nl',
        recognise: async () => { w.recogniseCalls += 1; return recognised; },
        saveSettings: async (doc, settings, userId) => { w.saved = { id: doc.id, settings, userId }; },
        sourceText: async () => OFFER,
        documentText: () => DOC_TEXT,
        fingerprint: async (doc) => `fp-${JSON.stringify(doc.settings || {}).length}`,
        fileName: (raw) => `${String(raw)}.pdf`,
        storage: { isAvailable: () => true, buildKey: (u, f, n) => `users/${u}/${f}/${n}`, uploadFile: async () => {}, uploadSealedFile: async () => {}, buildProxyUrl: (k) => `/api/storage/file/${k}` },
        limits: () => ({ maxRenders: 3, maxFactChars: 100_000 }),
        stamp: () => 's',
    };
    w.ctx = { userId: 'u1', chatFiles: [], officeFiles: createOfficeTurnFiles(() => []), renders: new Map() };
    return w;
}

const DOC = { id: 'doc1', name: 'Offerte nieuw', docType: 'quote', bodyHtml: '<p>x</p>', settings: {} };
const SOURCE = { name: 'Offerte.pdf', version: 1, storageKey: 'users/u1/uploads/o.pdf' };
const WORD_SOURCE = { name: 'Offerte.docx', version: 1, storageKey: 'users/u1/uploads/o.docx' };

test('delivery stores a recognised source as an explicit basedOn, checks against it and says so', async () => {
    const w = world(WORD_SOURCE);
    const out = await deliverDocumentPdf(DOC, {}, w.ctx, w.deps);
    assert.deepEqual(w.saved, { id: 'doc1', userId: 'u1', settings: { houseStyle: false, basedOn: WORD_SOURCE } });
    assert.equal(out.basedOn, 'based on Offerte.docx (recognised from its content)');
    assert.match(out.check.summary, /^check: \d+ of \d+ facts match Offerte\.docx/);
    assert.deepEqual(out.file.officeOf.derivedFrom, { name: 'Offerte.docx', version: 1 }, 'the panel steps back to the original');
});

test('nothing recognised: nothing stored, no check; an explicit basedOn is never second-guessed', async () => {
    const none = world(null);
    const plain = await deliverDocumentPdf(DOC, {}, none.ctx, none.deps);
    assert.deepEqual([none.saved, plain.basedOn, plain.check], [null, undefined, undefined]);
    const explicit = world(SOURCE);
    const out = await deliverDocumentPdf({ ...DOC, settings: { basedOn: { name: 'Other.docx', storageKey: 'users/u1/uploads/x.docx' } } }, {}, explicit.ctx, explicit.deps);
    assert.deepEqual([explicit.recogniseCalls, explicit.saved, out.basedOn], [0, null, undefined]);
    assert.match(out.check.summary, /Other\.docx/);
});

test('a document that names no source but holds a PDF of the chat is no second PDF: that PDF itself is changed (replace_pages)', async () => {
    const w = world(SOURCE);
    const uploads = [];
    w.deps.storage.uploadFile = async (k) => { uploads.push(k); };
    w.deps.storage.uploadSealedFile = async (k) => { uploads.push(k); };
    const out = await deliverDocumentPdf(DOC, {}, w.ctx, w.deps);
    assert.equal(out.steer, 'own_file', 'the chat shows one calm line, not a failed step');
    assert.match(out.error, /office_edit file "Offerte\.pdf" replace_pages \{pages:\[n\], source:\{documentId:"doc1"\}\}/);
    assert.match(out.error, /"Offerte\.pdf"/);
    assert.match(out.error, /create_document \{basedOn: "Offerte\.pdf"\}/, 'a separate PDF in a new look stays possible when asked for');
    assert.deepEqual([uploads, w.saved, w.recogniseCalls], [[], null, 1], 'no PDF stored, no source stored on the document');
});
