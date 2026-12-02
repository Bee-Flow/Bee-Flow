/**
 * document_download format "pdf" (integrations/documentPdfDelivery.mts): a designed document becomes a PDF card in
 * the chat, checked against the file it was made from, with layout warnings, at most DOCUMENT_REVIEW_MAX_RENDERS
 * times per document per turn. The renderer, the PDF reader, the source reader and the storage are injected.
 */

'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const { deliverDocumentPdf, basedOnOf } = require('./documentPdfDelivery.mts');
const { createOfficeTurnFiles } = require('../core/documents/officeFileVersions.mts');
const { addGeneratedFile } = require('../core/agentRuntime/generatedFiles.mts');
const { compactToolResultForLLM } = require('../usecases/ai/directChat/toolModelCopy.mts');

const SOURCE = 'Offerte\nTotaal incl. btw € 1.975,30\nDe meterkast is leeg bij aankomst en goed bereikbaar voor de monteur.\nGeachte Jan Visser,';
const DOC = {
    id: 'doc1', userId: 'alice', name: 'Offerte groepenkast', docType: 'quote',
    bodyHtml: '<h1>Offerte</h1><p>Geachte Jan Visser,</p><table><tr><td>Totaal incl. btw</td><td>€ 1.975,30</td></tr></table><p>De meterkast is leeg bij aankomst en goed bereikbaar voor de monteur.</p>',
    settings: { basedOn: { name: 'Offerte.pdf', version: 1, storageKey: 'users/alice/uploads/Offerte.pdf', sha256: 'abc' } },
};

function world(over = {}) {
    const w = { renders: 0, uploads: [], sourceReads: [] };
    w.deps = {
        render: async (doc, orgId, inspectPage) => {
            w.renders += 1;
            w.inspectPage = inspectPage;
            return { buffer: Buffer.from(`%PDF-${w.renders}`), inspected: { contentW: 680, contentH: 1000, height: 1500, overflow: [{ what: 'table "Totaal"', by: 30 }] } };
        },
        pdfFacts: async () => ({ pages: 2, pageChars: [1800, 20] }),
        sourceText: async (basedOn, userId) => { w.sourceReads.push([basedOn.storageKey, userId]); return SOURCE; },
        documentText: (doc) => doc.bodyHtml.split('<').map((part) => part.slice(part.indexOf('>') + 1)).join(' '),
        fingerprint: async (doc) => `fp-${doc.id}`,
        fileName: (raw) => `${String(raw)}.pdf`,
        storage: {
            isAvailable: () => true,
            buildKey: (userId, folder, name) => `users/${userId}/${folder}/${name}`,
            uploadFile: async (key, bytes, type) => { w.uploads.push({ key, bytes, type }); },
            buildProxyUrl: (key) => `/api/storage/file/${key}`,
        },
        limits: () => ({ maxRenders: 3, maxFactChars: 100_000 }),
        stamp: () => `s${w.uploads.length}`,
        ...over,
    };
    w.ctx = { userId: 'alice', orgId: 'org1', chatFiles: [], officeFiles: createOfficeTurnFiles(() => []), renders: new Map() };
    return w;
}

test('the PDF card: pages, the check against the original, the layout warnings and a version of the chat', async () => {
    const w = world();
    const out = await deliverDocumentPdf(DOC, {}, w.ctx, w.deps);
    const key = 'users/alice/documents/s0_Offerte groepenkast.pdf';
    assert.deepStrictEqual(w.uploads.map((u) => [u.key, u.type]), [[key, 'application/pdf']]);
    assert.deepStrictEqual(w.sourceReads, [['users/alice/uploads/Offerte.pdf', 'alice']]);
    const { check, layoutWarnings, officeOf, ...card } = out.file;
    assert.deepStrictEqual(card, {
        kind: 'pdf', name: 'Offerte groepenkast.pdf', mimeType: 'application/pdf', url: `/api/storage/file/${key}`, size: 6, pages: 2,
        documentId: 'doc1', builtVersion: 'fp-doc1', source: 'document_download', basedOn: { name: 'Offerte.pdf' },
    });
    assert.deepStrictEqual([check.ok, check.source, check.missing, check.changed], [true, 'Offerte.pdf', [], []]);
    assert.ok(check.facts >= 3 && check.kept === check.facts);
    assert.strictEqual(layoutWarnings.length, 2);
    assert.ok(layoutWarnings[0].startsWith('Wider than the page by 30 px'));
    assert.ok(layoutWarnings[1].includes('last page (2) holds only 20 characters'));
    assert.deepStrictEqual({ ...officeOf, packageHash: typeof officeOf.packageHash }, {
        name: 'Offerte groepenkast.pdf', version: 1, storageKey: key, format: 'pdf', packageHash: 'string', derivedFrom: { name: 'Offerte.pdf', version: 1 },
    });
    assert.strictEqual(out.check.ok, true);
    assert.match(out.check.summary, /Checked against Offerte\.pdf: \d+ of \d+/);
    assert.match(out.message, /write no link and do not send the person to Documents/);
    assert.strictEqual(typeof w.inspectPage, 'function', 'the page is measured before the PDF is made');
    // The model reads the result without the card (it carries the person's values in full).
    assert.strictEqual(compactToolResultForLLM(out).file, undefined);
});

test('a second PDF in the same turn replaces the card and keeps its version: no "Version 2" without a 1', async () => {
    const w = world();
    const files = [];
    const first = await deliverDocumentPdf(DOC, {}, w.ctx, w.deps);
    addGeneratedFile(files, first.file);
    const second = await deliverDocumentPdf(DOC, {}, w.ctx, w.deps);
    const replaced = addGeneratedFile(files, second.file);
    assert.strictEqual(replaced, first.file);
    assert.deepStrictEqual(files, [second.file]);
    assert.deepStrictEqual([first.pdf.version, second.pdf.version], [1, 1]);
    assert.deepStrictEqual(w.ctx.officeFiles.versions.map((v) => [v.version, v.storageKey]), [[1, second.file.officeOf.storageKey]]);
});

test('after a delivery in an earlier turn, this turn\'s re-renders are all the next version, listed once', async () => {
    const w = world();
    const earlier = await deliverDocumentPdf(DOC, {}, w.ctx, w.deps);
    const next = world();
    next.ctx.chatFiles = [{ name: earlier.pdf.name, kind: 'pdf', state: 'readable', storageKey: earlier.file.officeOf.storageKey, format: 'pdf', version: 1 }];
    const a = await deliverDocumentPdf(DOC, {}, next.ctx, next.deps);
    const b = await deliverDocumentPdf(DOC, {}, next.ctx, next.deps);
    assert.deepStrictEqual([a.pdf.version, b.pdf.version], [2, 2]);
    assert.strictEqual(next.ctx.officeFiles.versions.length, 1);
});

test('the fourth PDF of one document in one turn is refused: deliver what is there', async () => {
    const w = world();
    for (let i = 0; i < 3; i++) assert.strictEqual((await deliverDocumentPdf(DOC, {}, w.ctx, w.deps)).success, true);
    const fourth = await deliverDocumentPdf(DOC, {}, w.ctx, w.deps);
    assert.match(fourth.error, /Deliver what you have.*what is still off/);
    assert.strictEqual(w.renders, 3, 'not rendered a fourth time');
    const other = await deliverDocumentPdf({ ...DOC, id: 'doc2' }, {}, w.ctx, w.deps);
    assert.strictEqual(other.success, true, 'another document has its own count');
    const last = world();
    last.ctx.renders.set('doc1', 2);
    assert.match((await deliverDocumentPdf(DOC, {}, last.ctx, last.deps)).message, /last PDF of this document in this turn/);
});

test('a changed amount shows on the card and in the compact result', async () => {
    const w = world();
    const out = await deliverDocumentPdf({ ...DOC, bodyHtml: DOC.bodyHtml.replace('1.975,30', '1.975,00') }, {}, w.ctx, w.deps);
    assert.deepStrictEqual(out.file.check.changed.map((c) => [c.text, c.now]), [['€ 1.975,30', '€ 1.975,00']]);
    assert.deepStrictEqual(out.check.changed, ['€ 1.975,30 → € 1.975,00']);
    assert.match(out.message, /Put right what the check and layoutWarnings list/);
});

test('without basedOn there is no check; an original that cannot be read is said', async () => {
    const plain = world();
    const out = await deliverDocumentPdf({ ...DOC, settings: {} }, { fileName: 'Brief' }, plain.ctx, plain.deps);
    assert.deepStrictEqual([out.file.name, out.file.check, out.check, out.file.basedOn], ['Brief.pdf', undefined, undefined, undefined]);
    const gone = world({ sourceText: async () => null });
    const unread = await deliverDocumentPdf(DOC, {}, gone.ctx, gone.deps);
    assert.match(unread.check.summary, /could not be read again/);
    assert.strictEqual(unread.file.check, undefined);
});

test('refusals: a spreadsheet, storage that is off, a renderer that is down', async () => {
    const w = world();
    assert.match((await deliverDocumentPdf({ ...DOC, docType: 'spreadsheet' }, {}, w.ctx, w.deps)).error, /xlsx or csv/);
    const off = world();
    off.deps.storage.isAvailable = () => false;
    assert.match((await deliverDocumentPdf(DOC, {}, off.ctx, off.deps)).error, /storage is not available/);
    const down = world({ render: async () => { throw new Error('Styled PDF rendering is unavailable. Please retry when the renderer is available.'); } });
    assert.match((await deliverDocumentPdf(DOC, {}, down.ctx, down.deps)).error, /rendering is unavailable/);
    assert.deepStrictEqual(down.uploads, []);
});

test('basedOn in the settings is read only when well-formed', () => {
    assert.strictEqual(basedOnOf(null), null);
    assert.strictEqual(basedOnOf({ basedOn: { name: 'x.pdf' } }), null);
    assert.deepStrictEqual(basedOnOf({ basedOn: { name: 'x.pdf', storageKey: 'users/a/x.pdf', version: 2, extra: 1 } }), { name: 'x.pdf', storageKey: 'users/a/x.pdf', version: 2 });
});
