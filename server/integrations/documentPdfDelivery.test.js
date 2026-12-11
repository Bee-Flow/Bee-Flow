/**
 * document_download format "pdf" (integrations/documentPdfDelivery.mts): a designed document becomes a PDF card in
 * the chat, checked against the file it was made from, with layout warnings, at most DOCUMENT_REVIEW_MAX_RENDERS
 * times per document per turn. The renderer, the PDF reader, the source reader and the storage are injected.
 *
 * The last test writes the results the chat reads to documentPdfDelivery.lockstep.golden.json (agent-hub
 * steeredStep.lockstep.test.ts reads it). Update: UPDATE_GOLDEN=1 node --test integrations/documentPdfDelivery.test.js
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
        pages: async () => [],
        sourcePages: async () => null,
        language: async () => 'nl',
        recognise: async () => { w.recognised = (w.recognised ?? 0) + 1; return null; },
        saveSettings: async (doc, settings) => { w.saved = settings; },
        sourceText: async (basedOn, userId) => { w.sourceReads.push([basedOn.storageKey, userId]); return SOURCE; },
        documentText: (doc) => doc.bodyHtml.split('<').map((part) => part.slice(part.indexOf('>') + 1)).join(' '),
        fingerprint: async (doc) => `fp-${doc.id}${doc.rev ? `-${doc.rev}` : ''}`,
        fileName: (raw) => `${String(raw)}.pdf`,
        storage: {
            isAvailable: () => true,
            buildKey: (userId, folder, name) => `users/${userId}/${folder}/${name}`,
            uploadFile: async (key, bytes, type) => { w.uploads.push({ key, bytes, type }); },
            uploadSealedFile: async (key, bytes, type) => { w.uploads.push({ key, bytes, type }); },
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
    const key = 'users/alice/documents/s0_Offerte (nieuwe opmaak).pdf';
    assert.deepStrictEqual(w.uploads.map((u) => [u.key, u.type]), [[key, 'application/pdf']]);
    assert.deepStrictEqual(w.sourceReads, [['users/alice/uploads/Offerte.pdf', 'alice']]);
    const { check, layoutWarnings, officeOf, ...card } = out.file;
    assert.deepStrictEqual(card, {
        kind: 'pdf', name: 'Offerte (nieuwe opmaak).pdf', mimeType: 'application/pdf', url: `/api/storage/file/${key}`, size: 6, pages: 2,
        documentId: 'doc1', builtVersion: 'fp-doc1', source: 'document_download', basedOn: { name: 'Offerte.pdf' },
    });
    assert.deepStrictEqual([check.ok, check.source, check.missing, check.changed], [true, 'Offerte.pdf', [], []]);
    assert.ok(check.facts >= 3 && check.kept === check.facts);
    assert.strictEqual(layoutWarnings.length, 2);
    assert.ok(layoutWarnings[0].startsWith('Wider than the page by 30 px'));
    assert.ok(layoutWarnings[1].includes('last page (2) holds only 20 characters'));
    const { facts, quality, ...kept } = officeOf;
    assert.deepStrictEqual(quality, { pages: 2, measured: true, cut: 1, overlaps: 0, header: null, lost: 0, pictures: 0, doubled: 0 }, 'the numbers a remake is compared on');
    assert.deepStrictEqual({ ...kept, packageHash: typeof officeOf.packageHash }, {
        name: 'Offerte (nieuwe opmaak).pdf', version: 1, storageKey: key, format: 'pdf', packageHash: 'string', derivedFrom: { name: 'Offerte.pdf', version: 1 },
        built: { documentId: 'doc1', fingerprint: 'fp-doc1' },
    });
    assert.strictEqual(out.check.ok, true);
    assert.match(out.check.summary, /^check: (\d+) of \1 facts match Offerte\.pdf$/);
    assert.strictEqual(facts, out.check.summary, 'the card keeps the facts for later turns');
    assert.match(out.message, /^card: "Offerte \(nieuwe opmaak\)\.pdf" \(2 pages\) is in the chat with Open and Download; no link, nowhere else/);
    assert.match(out.message, /\nanswer_in: nl;/);
    assert.strictEqual(typeof w.inspectPage, 'function', 'the page is measured before the PDF is made');
    // The model reads the result without the card (it carries the person's values in full).
    assert.strictEqual(compactToolResultForLLM(out).file, undefined);
});

test('a second PDF in the same turn replaces the card and keeps its version: no "Version 2" without a 1', async () => {
    const w = world();
    const files = [];
    const first = await deliverDocumentPdf(DOC, {}, w.ctx, w.deps);
    addGeneratedFile(files, first.file);
    const second = await deliverDocumentPdf({ ...DOC, rev: 2 }, {}, w.ctx, w.deps);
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
    const a = await deliverDocumentPdf({ ...DOC, rev: 2 }, {}, next.ctx, next.deps);
    const b = await deliverDocumentPdf({ ...DOC, rev: 3 }, {}, next.ctx, next.deps);
    assert.deepStrictEqual([a.pdf.version, b.pdf.version], [2, 2]);
    assert.strictEqual(next.ctx.officeFiles.versions.length, 1);
});

test('the fourth PDF of one document in one turn is not made: the delivered version stands, no request for a new message', async () => {
    const w = world();
    for (let i = 0; i < 3; i++) assert.strictEqual((await deliverDocumentPdf({ ...DOC, rev: i + 1 }, {}, w.ctx, w.deps)).success, true);
    const fourth = await deliverDocumentPdf({ ...DOC, rev: 4 }, {}, w.ctx, w.deps);
    assert.deepStrictEqual([fourth.error, fourth.delivered, fourth.renderLimit, fourth.kept], [undefined, false, { used: 3, max: 3 }, { name: 'Offerte (nieuwe opmaak).pdf', version: 1 }]);
    assert.match(fourth.message, /^render_limit: 3 of 3 PDFs of this document made in this turn; no render made\ndelivered: "Offerte \(nieuwe opmaak\)\.pdf" version 1 stands/);
    assert.ok(!/new message|ask the person|tell the person/i.test(fourth.message), fourth.message);
    assert.strictEqual(w.renders, 3, 'not rendered a fourth time');
    const other = await deliverDocumentPdf({ ...DOC, id: 'doc2' }, {}, w.ctx, w.deps);
    assert.strictEqual(other.success, true, 'another document has its own count');
    const last = world();
    last.ctx.renders.set('doc1', 2);
    assert.match((await deliverDocumentPdf(DOC, {}, last.ctx, last.deps)).message, /renders_left: 0 for this document in this turn\nnext: none for this document in this turn \(no render left\); this PDF is the delivered one/);
});

test('a changed amount shows on the card and in the compact result', async () => {
    const w = world();
    const out = await deliverDocumentPdf({ ...DOC, bodyHtml: DOC.bodyHtml.replace('1.975,30', '1.975,00') }, {}, w.ctx, w.deps);
    assert.deepStrictEqual(out.file.check.changed.map((c) => [c.text, c.now]), [['€ 1.975,30', '€ 1.975,00']]);
    assert.deepStrictEqual(out.check.changed, ['€ 1.975,30 → € 1.975,00']);
    assert.match(out.message, /next: put right what check and layoutWarnings list with document_edit/);
});

test('without basedOn there is no check; an original that cannot be read is said', async () => {
    const plain = world();
    const out = await deliverDocumentPdf({ ...DOC, settings: {} }, { fileName: 'Brief' }, plain.ctx, plain.deps);
    assert.deepStrictEqual([out.file.name, out.file.check, out.check, out.file.basedOn], ['Brief.pdf', undefined, undefined, undefined]);
    const gone = world({ sourceText: async () => null });
    const unread = await deliverDocumentPdf(DOC, {}, gone.ctx, gone.deps);
    assert.strictEqual(unread.check.summary, 'check: Offerte.pdf could not be read again, so the facts were not checked');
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

test('a document that did not change since its PDF: the same card again, no render, no new name or version', async () => {
    const w = world();
    const first = await deliverDocumentPdf(DOC, {}, w.ctx, w.deps);
    const again = await deliverDocumentPdf(DOC, { fileName: 'Offerte-check' }, w.ctx, w.deps);
    assert.deepStrictEqual([w.renders, w.uploads.length], [1, 1], 'not rendered or stored again');
    assert.deepStrictEqual([again.unchanged, again.pdf, again.file], [true, { name: 'Offerte (nieuwe opmaak).pdf', version: 1 }, undefined], 'its card is already under this answer');
    assert.match(again.message, /^unchanged: nothing in the document changed since "Offerte \(nieuwe opmaak\)\.pdf" \(version 1\) was made; no new PDF made/);
    assert.strictEqual(again.facts, first.file.officeOf.facts);

    const next = world();
    next.ctx.chatFiles = require('../core/documents/chatFiles.mts').collectChatFiles([{ role: 'assistant', files: [first.file] }], 'alice');
    const later = await deliverDocumentPdf(DOC, {}, next.ctx, next.deps);
    assert.strictEqual(next.renders, 0);
    assert.deepStrictEqual([later.file.name, later.file.officeOf.version, later.file.officeOf.storageKey], [first.file.name, 1, first.file.officeOf.storageKey]);
    const edited = await deliverDocumentPdf({ ...DOC, rev: 2 }, {}, next.ctx, next.deps);
    assert.deepStrictEqual([next.renders, edited.pdf.version], [1, 2], 'a changed document is a new version');
});

test('without page pictures the next step says nothing about looking', async () => {
    const w = world();
    w.ctx.officeFiles.pagesViewable = () => false;
    const out = await deliverDocumentPdf({ ...DOC, bodyHtml: DOC.bodyHtml }, {}, w.ctx, { ...w.deps, render: async () => ({ buffer: Buffer.from('%PDF-1'), inspected: null }), pdfFacts: async () => ({ pages: 1, pageChars: [1800] }) });
    assert.ok(!out.message.includes('view_file_pages') && out.message.includes('do not say anything about how it looks'), out.message);
});

// ── A remake against the version the person has (round 3) ─────────────────────────────────────────

const GOOD = { contentW: 680, contentH: 1000, height: 1500, overflow: [] };
const CUT = { ...GOOD, overflow: [{ what: 'div.totals "Totalen"', by: 4 }], clipped: [{ what: 'div.side "Totalen"' }] };
/** A world whose renders measure as the layouts given in turn, and whose restores are recorded. */
function remakes(layouts) {
    const w = world({ pdfFacts: async () => ({ pages: 2, pageChars: [1800, 900] }) });
    let n = 0;
    w.deps.render = async () => { const inspected = layouts[Math.min(n, layouts.length - 1)]; n += 1; w.renders += 1; return { buffer: Buffer.from(`%PDF-${n}`), inspected }; };
    w.restores = [];
    w.deps.restore = async (doc, versionId, userId) => { w.restores.push([doc.id, versionId, userId]); return true; };
    return w;
}

test('a remake that cuts content off is not delivered: the version the person has stays, the document is put back', async () => {
    const w = remakes([GOOD, CUT]);
    const first = await deliverDocumentPdf({ ...DOC, versionId: 'rev-1' }, {}, w.ctx, w.deps);
    assert.deepStrictEqual(first.file.officeOf.built, { documentId: 'doc1', fingerprint: 'fp-doc1', versionId: 'rev-1' });
    const next = remakes([CUT]);
    next.ctx.chatFiles = require('../core/documents/chatFiles.mts').collectChatFiles([{ role: 'assistant', files: [first.file] }], 'alice');
    const worse = await deliverDocumentPdf({ ...DOC, rev: 2, versionId: 'rev-2' }, {}, next.ctx, next.deps);
    assert.deepStrictEqual([worse.delivered, worse.kept, worse.documentRestored, worse.pdf], [false, { name: 'Offerte (nieuwe opmaak).pdf', version: 1 }, true, undefined]);
    assert.deepStrictEqual(worse.regression, ['cut-off content 0 → 2']);
    assert.deepStrictEqual(next.restores, [['doc1', 'rev-1', 'alice']]);
    assert.deepStrictEqual(next.uploads, [], 'the worse PDF is not stored');
    assert.deepStrictEqual([worse.file.officeOf.storageKey, worse.file.officeOf.version], [first.file.officeOf.storageKey, 1], 'the card of the version that stays');
    assert.match(worse.message, /^outcome: not delivered; this render is worse than "Offerte \(nieuwe opmaak\)\.pdf" version 1 \(cut-off content 0 → 2\)\n/);
    assert.match(worse.message, /\ndocument: put back to the content of "Offerte \(nieuwe opmaak\)\.pdf" version 1\n/);
    assert.match(worse.message, /\nanswer_in: nl; the first sentence says that "Offerte \(nieuwe opmaak\)\.pdf" version 1 stays the delivered PDF and why$/);
    assert.ok(worse.layoutWarnings.some((l) => l.startsWith('Wider than the page by 4 px')), 'what was wrong with the render');
});

test('in one turn: a worse second render leaves the first as the card; a better third replaces it', async () => {
    const w = remakes([CUT, { ...CUT, clipped: [], overflow: [...CUT.overflow, { what: 'table', by: 9 }, { what: 'p', by: 3 }] }, GOOD]);
    const first = await deliverDocumentPdf({ ...DOC, versionId: 'rev-1' }, {}, w.ctx, w.deps);
    const second = await deliverDocumentPdf({ ...DOC, rev: 2 }, {}, w.ctx, w.deps);
    assert.deepStrictEqual([second.delivered, second.kept, second.file], [false, { name: first.pdf.name, version: 1 }, undefined], 'its card is already under this answer');
    assert.deepStrictEqual(w.ctx.officeFiles.versions.map((v) => v.storageKey), [first.file.officeOf.storageKey]);
    const third = await deliverDocumentPdf({ ...DOC, rev: 3 }, {}, w.ctx, w.deps);
    assert.deepStrictEqual([third.success, third.pdf.version, third.sinceDelivered], [true, 1, ['cut-off content 2 → 0']]);
    assert.match(third.message, /renders_left: 0 for this document in this turn/);
});

test('fewer pages or a picture gone is told, not refused; a header lost from a page is refused', async () => {
    const w = remakes([{ ...GOOD, images: [{ what: 'img.logo', width: 120, natural: 600 }] }, GOOD]);
    await deliverDocumentPdf(DOC, {}, w.ctx, w.deps);
    w.deps.pdfFacts = async () => ({ pages: 1, pageChars: [2500] });
    const shorter = await deliverDocumentPdf({ ...DOC, rev: 2 }, {}, w.ctx, w.deps);
    assert.deepStrictEqual([shorter.success, shorter.sinceDelivered], [true, ['pages 2 → 1', 'pictures 1 → 0']]);

    const h = remakes([GOOD]);
    h.deps.pages = async () => [{ height: 842, lines: [] }, { height: 842, lines: [] }];
    h.deps.headerPresence = () => [true, true];
    await deliverDocumentPdf(DOC, {}, h.ctx, h.deps);
    h.deps.headerPresence = () => [true, false];
    const lost = await deliverDocumentPdf({ ...DOC, rev: 2 }, {}, h.ctx, h.deps);
    assert.deepStrictEqual([lost.delivered, lost.regression], [false, ['page header on every page → on some pages']]);
});

test('page pictures of the PDF collapse after a delivered version; a render that stored nothing leaves them', async () => {
    const { collapseAfterOfficeEdits } = require('../core/documents/chatFilesPrompt.mts');
    const picture = { type: 'image_url', image_url: { url: 'data:image/png;base64,QUJD', detail: 'auto' } };
    /** A prompt with a look at page 1 of the delivered PDF, its picture inside the call's result. */
    const looked = () => [{ role: 'tool', tool_call_id: 'look', content: [{ type: 'text', text: '{"seen":"page 1"}' }, { type: 'text', text: '[view_file_pages: Offerte (nieuwe opmaak).pdf page 1 (version 1)]' }, picture] }];
    const collapsed = (/** @type {any} */ result) => collapseAfterOfficeEdits(looked(), [{ _toolName: 'document_download', _toolResult: result }]);

    const w = remakes([GOOD, CUT]);
    const first = await deliverDocumentPdf({ ...DOC, versionId: 'rev-1' }, {}, w.ctx, w.deps);
    assert.strictEqual(collapsed(first), 1, 'a delivered PDF is a new version: the pictures of the one before go');

    const next = remakes([CUT]);
    next.ctx.chatFiles = require('../core/documents/chatFiles.mts').collectChatFiles([{ role: 'assistant', files: [first.file] }], 'alice');
    const worse = await deliverDocumentPdf({ ...DOC, rev: 2, versionId: 'rev-2' }, {}, next.ctx, next.deps);
    assert.deepStrictEqual([worse.delivered, typeof worse.file?.officeOf?.storageKey], [false, 'string'], 'the card of the version that stays comes again');
    assert.strictEqual(collapsed(worse), 0, 'nothing stored: the pictures still show the delivered PDF');

    next.ctx.renders.set('doc1', 3);
    const limit = await deliverDocumentPdf({ ...DOC, rev: 3 }, {}, next.ctx, next.deps);
    assert.deepStrictEqual([limit.delivered, limit.renderLimit], [false, { used: 3, max: 3 }]);
    assert.strictEqual(collapsed(limit), 0);
    const later = remakes([GOOD]);
    later.ctx.chatFiles = next.ctx.chatFiles;
    const same = await deliverDocumentPdf({ ...DOC, versionId: 'rev-1' }, {}, later.ctx, later.deps);
    assert.deepStrictEqual([same.unchanged, same.file?.officeOf?.storageKey], [true, first.file.officeOf.storageKey]);
    assert.strictEqual(collapsed(same), 0, 'the same card again is no new version');
});

// ── The results the chat reads (agent-hub components/chat/MessageItem/steeredStep.lockstep.test.ts) ────────────────

const LOCKSTEP_GOLDEN = require('node:path').join(__dirname, 'documentPdfDelivery.lockstep.golden.json');
const LABELLED_SOURCE = 'Offerte\nDatum: 24 november 2026\nOmschrijving\tPrijs\nMontage\t€ 348,00\nTotaal incl. btw € 1.975,30\nDe meterkast is leeg bij aankomst en goed bereikbaar voor de monteur.';
/** The made PDF's lines: a column header renamed and a text added. */
const RENAMED_LINES = ['Offerte', 'Datum: 24 november 2026', 'Omschrijving Prijs excl. btw', 'Montage € 348,00', 'Totaal incl. btw € 1.975,30', 'De meterkast is leeg bij aankomst en goed bereikbaar voor de monteur.', 'Naam en handtekening'];

test('the results the chat reads: a delivered card with its check, a kept version, the render limit with and without a PDF', async () => {
    const { storedOutcome } = require('../core/tools/toolOutcome.mts');
    const lines = RENAMED_LINES.map((text, i) => ({ text, x: 50, endX: 400, y: 50 + i * 20, size: 11, columns: false }));
    const labelled = world({ sourceText: async () => LABELLED_SOURCE, pages: async () => [{ height: 842, lines }] });
    const card = await deliverDocumentPdf(DOC, {}, labelled.ctx, labelled.deps);
    assert.deepStrictEqual([card.file.check.counts.changedLabels > 0, card.file.check.counts.added > 0, card.file.check.wordForWord], [true, true, false]);

    const w = remakes([GOOD, CUT]);
    const first = await deliverDocumentPdf({ ...DOC, versionId: 'rev-1' }, {}, w.ctx, w.deps);
    const next = remakes([CUT]);
    next.ctx.chatFiles = require('../core/documents/chatFiles.mts').collectChatFiles([{ role: 'assistant', files: [first.file] }], 'alice');
    const kept = await deliverDocumentPdf({ ...DOC, rev: 2, versionId: 'rev-2' }, {}, next.ctx, next.deps);
    next.ctx.renders.set('doc1', 3);
    const limitKept = await deliverDocumentPdf({ ...DOC, rev: 3 }, {}, next.ctx, next.deps);
    const fresh = world();
    fresh.ctx.renders.set('doc1', 3);
    const limitNone = await deliverDocumentPdf(DOC, {}, fresh.ctx, fresh.deps);
    assert.deepStrictEqual([kept.kept?.version, limitKept.kept?.version, limitNone.kept, limitNone.delivered], [1, 1, undefined, false]);

    const cases = Object.entries({ delivered: card, kept, limitKept, limitNone })
        .map(([name, result]) => ({ case: name, tool: 'document_download', result, row: { name: 'document_download', args: {}, status: 'done', ...storedOutcome(result) } }));
    const text = `${JSON.stringify(cases, null, 1)}\n`;
    if (process.env.UPDATE_GOLDEN === '1') require('node:fs').writeFileSync(LOCKSTEP_GOLDEN, text);
    assert.deepStrictEqual(cases, JSON.parse(require('node:fs').readFileSync(LOCKSTEP_GOLDEN, 'utf8')), 'the chat reads this file: UPDATE_GOLDEN=1 rewrites it');
});

test('an incognito chat: the PDF reaches the browser on its card and is stored nowhere, also without storage on the server', async () => {
    const w = world();
    w.deps.storage.isAvailable = () => false;
    const sent = [];
    const ctx = { ...w.ctx, incognito: true, send: (event, data) => sent.push({ event, data }) };
    const out = await deliverDocumentPdf(DOC, {}, ctx, w.deps);
    assert.strictEqual(out.success, true, JSON.stringify(out).slice(0, 300));
    assert.deepStrictEqual(w.uploads, [], 'no object in storage');
    assert.deepStrictEqual(ctx.officeFiles.versions, [], 'no version of the chat');
    assert.deepStrictEqual([out.file, out.downloadUrl], [undefined, undefined]);
    assert.doesNotMatch(JSON.stringify(out), /data:|api\/storage/);
    assert.match(out.message, /stores nothing/);
    assert.deepStrictEqual(sent.map((s) => [s.event, s.data.kind, s.data.name, s.data.documentId, s.data.source]), [['file', 'pdf', 'Offerte (nieuwe opmaak).pdf', 'doc1', 'document_download']]);
    assert.strictEqual(Buffer.from(sent[0].data.url.split(',')[1], 'base64').toString(), '%PDF-1');
});
