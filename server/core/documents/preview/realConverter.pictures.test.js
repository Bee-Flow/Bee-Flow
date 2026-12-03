'use strict';
/**
 * Page pictures and the PDF card end to end (opt-in: OFFICE_TEST_SOFFICE=<a soffice binary>; the
 * PDF card also needs a local Chromium, OFFICE_TEST_CHROMIUM=<its binary>, or it is skipped):
 *
 *   1. view_file_pages on a PDF with a name, an IBAN and an e-mail address, the Privacy Shield on
 *      (its detector stubbed): every pixel where a value is drawn is cover colour in the picture the
 *      model gets, and the trust row counts the values covered;
 *   2. the same for a Word file, whose pages come from the real converter (the value boxes taken
 *      from the converter PDF's own text layer);
 *   3. right after an office_edit, view_file_pages on the new version waits for the converter (the edit only
 *      started the conversion) and returns its picture with the `seen` line;
 *   4. the same on a deck through a tool round as the chat runs it: the picture goes inside the result of the
 *      view_file_pages call, after its label with the version, and the Claude adapter sends it in that call's
 *      tool_result (OFFICE_TEST_DECK=<a .pptx> takes that deck instead of the generated one);
 *   5. document_download pdf of a two-page quote: the real Chromium render, the real layout lint and
 *      the fact check against the original's text; what the model reads of it.
 *
 * Run: cd server && OFFICE_TEST_SOFFICE=/path/to/soffice OFFICE_TEST_CHROMIUM=/path/to/chrome-headless-shell \
 *      node --test core/documents/preview/realConverter.pictures.test.js
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { A4, quotePdf, stubDetector, stubTokeniser } = require('../../../testUtils/pagePictureFixtures.mts');
const { runPagePicturesJob } = require('../pagePictures/job.mts');
const { VALUE_FILL, VALUE_INK } = require('../pagePictures/render.mts');
const { executeViewFilePages } = require('../../tools/viewFilePagesTool.mts');
const { modelCopyOf } = require('../../../usecases/ai/directChat/toolModelCopy.mts');
const { createPictureTray, trayed, placeRoundPictures } = require('../../../usecases/ai/directChat/roundPictures.mts');
const ClaudeProvider = require('../../providers/claude');
const { layoutDeck } = require('../../../testUtils/ooxmlPptxFixtures');
const { skip, startConverter, harness, textLayer } = require('./realConverter.testkit');

const chromium = process.env.OFFICE_TEST_CHROMIUM || '';
// Read by the browser provider when it loads: with a local Chromium it may launch one here.
if (chromium) process.env.BROWSER_ALLOW_LOCAL_LAUNCH = 'true';
const VALUES = [{ text: 'Jan Jansen', category: 'person' }, { text: 'NL91 ABNA 0417 1643 00', category: 'iban' }, { text: 'jan.jansen@example.com', category: 'email' }];
const LIMITS = { perCall: 4, perTurn: 6, longEdge: 1024, textLongEdge: 1568, regionMaxScale: 6, maxPixels: 4_000_000, timeoutMs: 0, maxFileBytes: 50_000_000, imagesPerCall: 20, renderWaitMs: 60_000 };

const rgb = (hex) => [1, 3, 5].map((i) => Number.parseInt(hex.slice(i, i + 2), 16));

/** Whether a pixel lies between the cover's fill and its label ink (anti-aliased label pixels included). */
function isCover(px) {
    const a = rgb(VALUE_FILL); const b = rgb(VALUE_INK);
    const d = b.map((v, i) => v - a[i]);
    const len2 = d.reduce((s, v) => s + v * v, 0);
    const t = Math.max(0, Math.min(1, d.reduce((s, v, i) => s + v * (px[i] - a[i]), 0) / len2));
    return a.every((v, i) => Math.abs(v + t * d[i] - px[i]) <= 6);
}

async function pixels(png) {
    const { loadImage, createCanvas } = require('@napi-rs/canvas');
    const img = await loadImage(png);
    const c = createCanvas(img.width, img.height);
    c.getContext('2d').drawImage(img, 0, 0);
    const data = c.getContext('2d').getImageData(0, 0, img.width, img.height).data;
    return { width: img.width, height: img.height, at: (x, y) => { const i = (y * img.width + x) * 4; return [data[i], data[i + 1], data[i + 2]]; } };
}

/** The share of the pixels in a rectangle (picture px) that are cover colour. */
function coverShare(img, r) {
    let all = 0; let cover = 0;
    for (let y = Math.ceil(r.y0); y < Math.floor(r.y1); y += 1) {
        for (let x = Math.ceil(r.x0); x < Math.floor(r.x1); x += 1) { all += 1; if (isCover(img.at(x, y))) cover += 1; }
    }
    return { all, share: all ? cover / all : 0 };
}

/** The page-picture dependencies over the harness's storage and converter, the Privacy Shield off. */
function shieldOffDeps(h) {
    return {
        storage: h.kit.storage, renderer: h.renderer, limits: LIMITS,
        runJob: (hd, b, a) => runPagePicturesJob(hd, b, a, { timeoutMs: 0 }),
        maskDeps: async () => { throw new Error('the shield is off in this test'); },
    };
}

/** view_file_pages over one file, the shield on with the stub detector; the pictures and the trust rows it sent. */
function pictureCall(file, bytes, renderer) {
    const { Readable } = require('node:stream');
    const pictures = []; const events = [];
    const deps = {
        storage: { isAvailable: () => true, streamFile: async () => ({ stream: Readable.from([bytes]), contentLength: bytes.length }) },
        renderer, limits: LIMITS,
        runJob: (h, b, a) => runPagePicturesJob(h, b, a, { timeoutMs: 0 }),
        maskDeps: async () => { const map = {}; return { tokenMap: map, detect: stubDetector(VALUES), tokenise: stubTokeniser(map) }; },
    };
    const ctx = {
        userId: 'u1', conversationId: `c-${file.name}`, chatFiles: [file], officeFiles: null, orgShield: { enabled: true },
        onViewImage: (part, name) => pictures.push({ part, name }), send: (event, data) => events.push({ event, data }),
    };
    return { run: () => executeViewFilePages({ pages: '1' }, ctx, deps), pictures, events };
}

const pngOf = (picture) => Buffer.from(String(picture.part.image_url.url).split(',')[1], 'base64');

test('page pictures of a PDF: every value covered, pixel by pixel; the trust row counts them', async (t) => {
    const fixture = await quotePdf();
    const call = pictureCall({ name: 'Quote.pdf', kind: 'pdf', state: 'readable', storageKey: 'users/u1/uploads/quote.pdf', format: 'pdf' }, fixture.bytes, null);
    const out = await call.run();
    const img = await pixels(pngOf(call.pictures[0]));
    const scale = img.height / A4.h;
    const shares = fixture.values.map((v) => ({ value: v.text, ...coverShare(img, { x0: v.x * scale + 1, y0: v.y * scale + 1, x1: (v.x + v.width) * scale - 1, y1: (v.y + v.size) * scale - 1 }) }));
    const row = call.events.find((e) => e.event === 'file_pictures').data.rows[0];
    t.diagnostic(`PDF: shown ${JSON.stringify(out.shown)}, picture ${img.width}×${img.height}, covered shares ${JSON.stringify(shares)}, trust row count ${row.count}`);
    for (const s of shares) assert.equal(s.share, 1, `${s.value}: ${Math.round(s.share * 100)}% of its pixels covered`);
    assert.equal(row.count, 3);
    assert.equal(out.shown[0].covered, 3);
});

/** A Word letter with the three values each on a line of its own. */
async function wordLetter() {
    const d = require('docx');
    const doc = new d.Document({ sections: [{ children: [
        new d.Paragraph({ heading: d.HeadingLevel.HEADING_1, text: 'Offerte' }),
        new d.Paragraph('Aan:'), new d.Paragraph(VALUES[0].text),
        new d.Paragraph('Rekening:'), new d.Paragraph(VALUES[1].text),
        new d.Paragraph('E-mail:'), new d.Paragraph(VALUES[2].text),
        new d.Paragraph('Betaling binnen 30 dagen na de factuurdatum.'),
    ] }] });
    return d.Packer.toBuffer(doc);
}

test('page pictures of a Word file through the converter: every value covered; the trust row counts them', { skip, timeout: 300_000 }, async (t) => {
    const started = await startConverter(t);
    const h = await harness(t, started.client);
    const bytes = await wordLetter();
    const file = { name: 'Brief.docx', kind: 'document', state: 'readable', storageKey: 'users/u1/uploads/brief.docx', format: 'docx' };
    const call = pictureCall(file, bytes, h.renderer);
    const out = await call.run();
    assert.equal(out.error, undefined, out.error);
    const pdf = await h.renderer.renderOfficeToPdf({ bytes, format: 'docx', ownerPrefix: 'users/u1/' });
    const [page] = await textLayer(pdf.pdf);
    const img = await pixels(pngOf(call.pictures[0]));
    const scale = img.height / page.height;
    const shares = VALUES.map((v) => {
        const line = page.lines.find((l) => l.text.includes(v.text));
        const first = line.items[0]; const last = line.items[line.items.length - 1];
        const size = Math.abs(first.transform[3]) || first.height;
        const box = { x0: first.transform[4], x1: last.transform[4] + last.width, top: page.height - line.y - size * 0.75, bottom: page.height - line.y };
        return { value: v.text, ...coverShare(img, { x0: box.x0 * scale + 1, y0: box.top * scale + 1, x1: box.x1 * scale - 1, y1: box.bottom * scale - 1 }) };
    });
    const row = call.events.find((e) => e.event === 'file_pictures').data.rows[0];
    t.diagnostic(`Word: shown ${JSON.stringify(out.shown)}, picture ${img.width}×${img.height}, covered shares ${JSON.stringify(shares)}, trust row count ${row.count}`);
    for (const s of shares) assert.ok(s.share >= 0.98, `${s.value}: ${Math.round(s.share * 100)}% of its pixels covered`);
    assert.equal(row.count, 3);
});

test('view_file_pages right after an office_edit waits for the new version\'s conversion and shows it', { skip, timeout: 300_000 }, async (t) => {
    const started = await startConverter(t);
    const h = await harness(t, started.client);
    const name = 'Brief.docx';
    const upload = h.kit.upload(name, await wordLetter());
    const turn = { ...h.kit.turn([{ role: 'user', attachments: [upload] }]), conversationId: 'conv-pages' };
    const edited = await h.kit.edit(turn, { file: { name }, operations: [{ op: 'set_style', style: 'Normal', font: 'minor', size: 12 }] });
    assert.equal(edited.error, undefined, edited.error);
    assert.equal(edited.version, 2);
    const pictures = [];
    const deps = shieldOffDeps(h);
    const ctx = { ...turn, orgShield: null, onViewImage: (part, n) => pictures.push({ part, name: n }), send: () => {} };
    // The converter has not drawn version 2 yet: the edit only started it (warmPreview), so the call must wait.
    const first = await h.renderer.renderOfficeToPdf({ bytes: h.kit.bytesOf(edited.file), format: 'docx', ownerPrefix: `users/${h.kit.userId}/` });
    const from = performance.now();
    const out = await executeViewFilePages({ file: { name }, pages: '1' }, ctx, deps);
    const took = Math.round(performance.now() - from);
    t.diagnostic(`view_file_pages after office_edit: converter said "${first.status}" first; the call took ${took} ms; seen: ${out.seen}`);
    assert.equal(out.error, undefined, out.error);
    assert.match(out.seen, /^You are looking at page 1 of "Brief\.docx" \(version 2, \d+ pages?\)/);
    assert.equal(pictures.length, 1, 'the picture reaches the turn');
});

test('after an office_edit on a deck, view_file_pages puts its picture inside its own tool result, labelled with the version', { skip, timeout: 300_000 }, async (t) => {
    const started = await startConverter(t);
    const h = await harness(t, started.client);
    const given = process.env.OFFICE_TEST_DECK || '';
    const name = given ? require('node:path').basename(given) : 'Deck.pptx';
    const bytes = given ? await require('node:fs/promises').readFile(given) : await layoutDeck();
    const turn = { ...h.kit.turn([{ role: 'user', attachments: [h.kit.upload(name, bytes)] }]), conversationId: 'conv-deck' };
    const edited = await h.kit.edit(turn, { file: { name }, operations: [{ op: 'format_text', slides: '1', match: { role: 'title' }, bold: true }] });
    assert.equal(edited.error, undefined, edited.error);
    assert.equal(edited.version, 2);

    const messages = [
        { role: 'user', content: 'Maak de titel vet en kijk of het goed staat' },
        { role: 'assistant', content: null, tool_calls: [{ id: 'look', type: 'function', function: { name: 'view_file_pages', arguments: '{"pages":"1"}' } }] },
    ];
    const tray = createPictureTray();
    const elsewhere = [];
    const ctx = trayed({ ...turn, orgShield: null, onViewImage: (part, label) => elsewhere.push(label), send: () => {} }, tray, 'look');
    const out = await executeViewFilePages({ file: { name }, pages: '1' }, ctx, shieldOffDeps(h));
    assert.equal(out.error, undefined, out.error);
    messages.push({ role: 'tool', tool_call_id: 'look', content: JSON.stringify(modelCopyOf(out)) });
    const placed = placeRoundPictures(messages, tray, { inResult: true, results: [{ _toolName: 'view_file_pages', _toolResult: out }] });
    t.diagnostic(`deck ${name}: seen ${out.seen}`);
    assert.equal(placed, 1);
    assert.deepEqual(elsewhere, [], 'no picture on the person\'s message');
    const content = /** @type {any[]} */ (messages[2].content);
    assert.equal(content[1].text, `[view_file_pages: ${name} page 1 (version 2)]`);
    assert.match(String(content[2].image_url.url), /^data:image\/(png|jpeg|webp);base64,/);
    const sent = new ClaudeProvider().normalizeMessages(messages);
    const result = sent.flatMap((m) => (Array.isArray(m.content) ? m.content : [])).find((b) => b.type === 'tool_result');
    assert.equal(result.tool_use_id, 'look');
    assert.deepEqual(result.content.map((c) => c.type), ['text', 'text', 'image'], 'the picture travels in the tool_result of its own call');
});

const QUOTE_CSS = '@page { size: A4; margin: 18mm 16mm; } body { font: 10.5pt/1.45 Arial, sans-serif; color: #1F2937; } h1 { font-size: 20pt; color: #1D3A8A; } table { width: 100%; border-collapse: collapse; } td, th { border-bottom: 1px solid #E5E7EB; padding: 4px 6px; text-align: left; } td.n { text-align: right; } .totals td { font-weight: bold; }';
const LINES = Array.from({ length: 34 }, (_, i) => [`Werkzaamheden fase ${i + 1}: controle, vervanging en rapportage`, 2 + (i % 3), 45 + i * 3.5]);

/** A two-page quote as a designed document, and the text of the original it was made from. */
function twoPageQuote() {
    const euro = (n) => `€ ${n.toFixed(2).replace('.', ',').replace(/\B(?=(\d{3})+(?!\d))/g, '.')}`;
    const rows = LINES.map(([what, qty, price]) => `<tr><td>${what}</td><td class="n">${qty}</td><td class="n">${euro(price)}</td><td class="n">${euro(qty * price)}</td></tr>`).join('');
    const total = LINES.reduce((n, [, q, p]) => n + q * p, 0);
    const bodyHtml = `<h1>Offerte 2027-014</h1><p>Aan: Jan Jansen, Keizersgracht 12, Amsterdam</p><p>Datum: 3 december 2026 · Geldig tot 31 januari 2027</p>`
        + `<table><thead><tr><th>Omschrijving</th><th>Aantal</th><th>Prijs</th><th>Bedrag</th></tr></thead><tbody>${rows}</tbody>`
        + `<tfoot class="totals"><tr><td colspan="3">Totaal</td><td class="n">${euro(total)}</td></tr></tfoot></table>`
        + '<p>Betaling binnen 30 dagen na de factuurdatum.</p>';
    const source = ['Offerte 2027-014', 'Aan: Jan Jansen, Keizersgracht 12, Amsterdam', 'Datum: 3 december 2026 · Geldig tot 31 januari 2027',
        ...LINES.map(([what, qty, price]) => `${what} ${qty} ${euro(price)} ${euro(qty * price)}`), `Totaal ${euro(total)}`, 'Betaling binnen 30 dagen na de factuurdatum.'].join('\n');
    return { doc: { id: 'doc-quote', userId: 'u1', name: 'Offerte 2027-014', docType: 'quote', bodyHtml, css: QUOTE_CSS, settings: { basedOn: { name: 'Offerte.pdf', version: 1, storageKey: 'users/u1/uploads/Offerte.pdf' } } }, source };
}

test('the PDF card: a two-page quote through the real Chromium render, layout lint and fact check', { skip: chromium ? false : 'set OFFICE_TEST_CHROMIUM to a Chromium binary to run', timeout: 300_000 }, async (t) => {
    const { chromium: pw } = require('playwright');
    const provider = require('../../../services/browserProvider');
    // No browser container: the provider launches the local binary (its endpoint lookup refused).
    provider.__setDepsForTests({
        pwtRunner: { getBrowserEndpoint: async () => { throw new Error('no browser container in this test'); } },
        chromium: () => ({ launch: (o) => pw.launch({ ...o, executablePath: chromium }) }),
    });
    t.after(async () => { await provider.close(); provider.__setDepsForTests(); });
    const { deliverDocumentPdf, defaultPdfDeliveryDeps } = require('../../../integrations/documentPdfDelivery.mts');
    const { renderStyledHtmlToPdf } = require('../render/documentPdf');
    const { officeKit } = require('../../../testUtils/officeToolKit');
    const { createOfficeTurnFiles } = require('../officeFileVersions.mts');
    const { doc, source } = twoPageQuote();
    const kit = officeKit();
    const deps = {
        ...defaultPdfDeliveryDeps(),
        render: async (d, _org, inspectPage) => renderStyledHtmlToPdf({ html: `<!DOCTYPE html><html><head><meta charset="utf-8"><style>${d.css}</style></head><body>${d.bodyHtml}</body></html>`, inspectPage, allowFallback: false }),
        sourceText: async () => source,
        fileName: (raw) => `${String(raw)}.pdf`,
        storage: kit.storage,
        fingerprint: async () => 'fp',
    };
    const started = performance.now();
    const out = await deliverDocumentPdf(doc, {}, { userId: 'u1', orgId: null, chatFiles: [], officeFiles: createOfficeTurnFiles(() => []), renders: new Map() }, deps);
    assert.equal(out.error, undefined, out.error);
    t.diagnostic(`PDF card: ${out.pdf.pages} pages, ${out.pdf.size} bytes, ${Math.round(performance.now() - started)} ms; lint ${JSON.stringify(out.layoutWarnings ?? [])}; check ${JSON.stringify(out.check)}`);
    // Where the break really fell, from the PDF's own text: the lint's claim is checked against it.
    const pages = await textLayer(kit.files.get(out.file.officeOf.storageKey));
    t.diagnostic(`page break: page 1 ends ${JSON.stringify(pages[0].lines.slice(-2).map((l) => l.text))}; page 2 starts ${JSON.stringify(pages[1].lines.slice(0, 2).map((l) => l.text))}`);
    t.diagnostic(`what the model reads: ${modelCopyOf(out, true).length} characters: ${modelCopyOf(out, true)}`);
    assert.equal(out.pdf.pages, 2);
    // No row of this quote is split (each is one line): the lint says nothing about rows.
    assert.ok(!(out.layoutWarnings ?? []).some((w) => w.startsWith('Table row split')), JSON.stringify(out.layoutWarnings));
    assert.equal(out.check.ok, true, JSON.stringify(out.check));
});
