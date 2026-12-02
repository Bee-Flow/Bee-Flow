'use strict';
/**
 * The file panel end to end with the real document converter (opt-in: OFFICE_TEST_SOFFICE=<a soffice
 * binary>). The converter wrapper (office-render/src/main.mjs) is started as a plain Node process on a
 * free local port and stopped afterwards; storage and sign-in are fakes, everything else is the
 * product's own code:
 *
 *   1. a realistic deck from the product's own presentation builder, and the hand-written layout
 *      fixture (inherited placeholder boxes, a group, a hidden slide, a full-slide picture);
 *   2. office_inspect (layout overview) and office_edit through the chat tools: a text format on two
 *      selected titles, distinct solid fills on chosen shapes, set_background with a generated picture;
 *   3. the new version's hit map and its PDF through GET /api/file-previews (202 while the converter
 *      works, then 200), the conversion started by the edit itself (warmPreview);
 *   4. the PDF has one page per visible slide, each page has the hit map's aspect (±1%), and the
 *      overlay lines up: on the page rasterised with the server's pdf.js renderer, the pixels inside
 *      a filled shape's hit-map box have its colour and those just outside do not (a normal shape, a
 *      shape whose box is inherited from the layout or master, a group member);
 *   5. the selection block for two titles, and the characters of everything the model reads of the
 *      office tools in the turn.
 *
 *   6. a rotated shape (30°): its hit-map box is the box around the rotated shape, so the fill's
 *      outer edges meet it within 2 px; the fill covers only part of that box (its corners are empty).
 *
 * Measurements (edge offsets in pixels, timings, sizes) are printed as test diagnostics.
 * The shared pieces are in ./realConverter.testkit.js; Word, Excel, page pictures and the PDF card
 * have their own files next to this one.
 *
 * Run: cd server && OFFICE_TEST_SOFFICE=/path/to/soffice node --test core/documents/preview/realConverter.test.js
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { layoutDeck, deckPptx, sp } = require('../../../testUtils/ooxmlPptxFixtures');
const { runOoxmlJobInProcess } = require('../ooxml/worker.mts');
const { resolveFileSelection } = require('../../../usecases/ai/directChat/fileSelection.mts');
const { modelCopyOf } = require('../../../usecases/ai/directChat/toolModelCopy.mts');
const { renderPdfPagesToImages } = require('../pdfToImages');
const { skip, LONG_EDGE, ms, startConverter, rasterOf, alignment, harness, pdfThroughRoute } = require('./realConverter.testkit');

/** A deck as the product's own builder makes it: a cover, statistics, two columns, a timeline, a quote. */
async function builderDeck() {
    const { normalizeDeck } = require('../deckModel');
    const { buildPresentation } = require('../office/officegen');
    const markdown = [
        '# Kwartaalrapport Q3', '', '## Waar we staan', '- Omzet groeide 12%', '- Twee nieuwe klanten', '  - Een in de zorg', '- Team uitgebreid naar 14', '',
        '## Cijfers', '```stats', '€ 1,2M | Omzet | +12%', '87% | Tevredenheid | +4', '14 | Medewerkers | +3', '```', '',
        '## Aanpak', '### Plan', '- Doelen per team', '- Elke maand bijsturen', '### Uitvoering', '- Korte sprints', '- Demo na elke sprint', '',
        '## Stappen', '<!-- layout: timeline -->', '- Oriëntatie', '- Pilot', '- Uitrol', '- Evaluatie', '',
        '## Klantverhaal', '> Sinds de overstap besparen we twee uur per dag.', '', '## Vragen?', 'Dank voor je aandacht.',
    ].join('\n');
    return (await buildPresentation({ deck: normalizeDeck({ title: 'Kwartaalrapport Q3', markdown }) })).buffer;
}

/** One deck through the whole chain; `edit` picks the operations from the hit map of version 1. */
async function runDeck(t, h, { name, bytes, edit, fills, titles }) {
    const report = {};
    const upload = h.kit.upload(name, bytes);
    const turn = { ...h.kit.turn([{ role: 'user', attachments: [upload] }]), conversationId: 'conv-e2e' };
    const overview = await h.kit.inspect(turn, { file: { name }, view: 'layout' });
    assert.equal(overview.error, undefined, overview.error);
    const operations = edit(overview.text);
    const edited = await h.kit.edit(turn, { file: { name }, operations });
    assert.equal(edited.error, undefined, edited.error);
    const modelChars = [overview, edited].map((r) => modelCopyOf(r, true).length);
    report.modelChars = { inspect: modelChars[0], edit: modelChars[1], total: modelChars[0] + modelChars[1] };

    const v2 = h.kit.bytesOf(edited.file);
    const key = edited.file.officeOf.storageKey;
    let from = performance.now();
    const map = (await h.api.call('GET', `/api/file-previews?file=${encodeURIComponent(key)}&part=map`)).body;
    report.hitMapMs = ms(from);
    from = performance.now();
    const { pdf, answers } = await pdfThroughRoute(h, key, v2);
    report.conversionMs = ms(from);
    report.routeAnswers = answers.join(' → ');
    from = performance.now();
    await h.client.convert({ bytes: v2, format: 'pptx' });
    report.directConversionMs = ms(from);
    from = performance.now();
    const first = await renderPdfPagesToImages(pdf, { maxPages: 1, targetLongEdge: LONG_EDGE });
    report.firstRasterMs = ms(from);
    assert.ok(first, '@napi-rs/canvas is needed to rasterise');

    const visible = map.pages.filter((p) => p.page !== null);
    const all = await renderPdfPagesToImages(pdf, { maxPages: 50, targetLongEdge: LONG_EDGE });
    assert.equal(all.totalPages, visible.length, 'one PDF page per visible slide');
    const pages = await Promise.all(all.images.map((img) => rasterOf(img.base64)));
    for (const p of visible) {
        const page = pages[p.page - 1];
        assert.ok(Math.abs(page.width / page.height / p.aspect - 1) <= 0.01, `page ${p.page}: ${page.width}×${page.height} against aspect ${p.aspect}`);
    }
    report.pages = `${all.totalPages} pages for ${map.pages.length} slides (${map.pages.length - visible.length} hidden), ${pages[0].width}×${pages[0].height} px`;
    report.shapes = {};
    for (const [ref, { color, what }] of Object.entries(fills)) {
        const hitPage = map.pages.find((p) => p.objects.some((o) => o.ref === ref));
        const object = hitPage.objects.find((o) => o.ref === ref);
        const found = alignment(pages[hitPage.page - 1], object.box, color);
        report.shapes[ref] = { what, ...found.offsets, inside: Math.round(found.inside * 100), outside: Math.round(found.outside * 100) };
        for (const [edge, offset] of Object.entries(found.offsets)) assert.ok(Math.abs(offset) <= 2, `${ref} (${what}) ${edge} edge is ${offset} px off`);
        assert.ok(found.inside >= 0.6, `${ref}: only ${Math.round(found.inside * 100)}% of its box has its fill`);
        assert.ok(found.outside <= 0.02, `${ref}: ${Math.round(found.outside * 100)}% of the ring outside has its fill`);
    }

    let described = '';
    const selection = await resolveFileSelection({ name, version: 2, items: titles }, { chatFiles: h.kit.nextTurn(turn).chatFiles, userId: h.kit.userId }, {
        readBytes: async () => v2,
        describe: async (buffer, refs, file) => {
            const { result } = await runOoxmlJobInProcess({ handler: 'pptx.selection', buffer, args: { refs, file } });
            described = result.text;
            return result;
        },
        scan: async (text) => ({ text }),
    });
    // The block of the selected objects; the volatile prompt adds a fixed instruction above it.
    report.selection = { block: described.length, withInstruction: selection.block.length };
    assert.ok(described.length < 800, `the selection block is ${described.length} characters:\n${described}`);
    assert.ok(selection.block.endsWith(described));
    return report;
}

test('the file panel with the real converter: page per visible slide, aspect, and the overlay on the pixels', { skip, timeout: 600_000 }, async (t) => {
    const started = await startConverter(t);
    t.diagnostic(`converter ${started.version}`);
    const h = await harness(t, started.client);

    const fixture = await runDeck(t, h, {
        name: 'Historie.pptx', bytes: await layoutDeck(), titles: ['s1/2', 's2/2'],
        fills: {
            's4/5': { color: '#FF8C00', what: 'normal shape' },
            's1/2': { color: '#FF00FF', what: 'placeholder, box from the layout' },
            's1/3': { color: '#00B4FF', what: 'placeholder, box from the master' },
            's2/6': { color: '#32CD32', what: 'group member' },
        },
        edit: (overview) => {
            assert.ok(overview.startsWith('deck 4 slides (1 hidden)'), overview);
            return [
                { op: 'format_text', refs: ['s1/2', 's2/2'], color: '#FFFFFF', bold: true },
                { op: 'set_fill_line', refs: ['s1/2'], fill: '#FF00FF', line: 'none' },
                { op: 'set_fill_line', refs: ['s1/3'], fill: '#00B4FF', line: 'none' },
                { op: 'set_fill_line', refs: ['s2/6'], fill: '#32CD32', line: 'none' },
                { op: 'set_fill_line', refs: ['s4/5'], fill: '#FF8C00', line: 'none' },
                { op: 'set_background', slides: '1-2', image: 'asset:img_e2e' },
            ];
        },
    });
    t.diagnostic(`layout fixture: ${JSON.stringify(fixture)}`);

    const builder = await runDeck(t, h, {
        name: 'Kwartaalrapport.pptx', bytes: await builderDeck(), titles: ['s2/2', 's3/2'],
        fills: {
            's2/3': { color: '#FF00FF', what: 'builder text box' },
            's4/3': { color: '#00B4FF', what: 'builder card' },
        },
        edit: (overview) => {
            assert.ok(overview.includes('themeCoverage 0%'), overview);
            return [
                { op: 'format_text', refs: ['s2/2', 's3/2'], color: 'accent2', bold: true },
                { op: 'set_fill_line', refs: ['s2/3'], fill: '#FF00FF', line: 'none' },
                { op: 'set_fill_line', refs: ['s4/3'], fill: '#00B4FF', line: 'none' },
                { op: 'set_background', slides: '5', image: 'asset:img_e2e' },
            ];
        },
    });
    t.diagnostic(`builder deck: ${JSON.stringify(builder)}`);
});

/** One slide: a plain orange box and a blue one rotated 30°, both 30 % × 20 % of the slide. */
function rotatedDeck() {
    const W = 12192000; const H = 6858000;
    const box = (x, y) => [Math.round(x * W), Math.round(y * H), Math.round(0.3 * W), Math.round(0.2 * H)];
    return deckPptx({
        master: { shapes: [] }, layouts: [{ shapes: [] }],
        slides: [{ shapes: [
            sp({ id: 2, name: 'Plain', box: box(0.08, 0.35), fill: 'FF8C00' }),
            sp({ id: 3, name: 'Rotated', box: box(0.58, 0.35), fill: '00B4FF', rot: 30 * 60000 }),
        ] }],
    });
}

test('a rotated shape: where its fill is against its hit-map box', { skip, timeout: 300_000 }, async (t) => {
    const started = await startConverter(t);
    const h = await harness(t, started.client);
    const bytes = await rotatedDeck();
    const upload = h.kit.upload('Rotated.pptx', bytes);
    const map = (await h.api.call('GET', `/api/file-previews?file=${encodeURIComponent(upload.storageKey)}&part=map`)).body;
    const { pdf } = await pdfThroughRoute(h, upload.storageKey, bytes);
    const [img] = (await renderPdfPagesToImages(pdf, { maxPages: 1, targetLongEdge: LONG_EDGE })).images;
    const page = await rasterOf(img.base64);
    const objects = Object.fromEntries(map.pages[0].objects.map((o) => [o.ref, o]));
    const plain = alignment(page, objects['s1/2'].box, '#FF8C00');
    const rotated = alignment(page, objects['s1/3'].box, '#00B4FF');
    t.diagnostic(`rotated shape: plain ${JSON.stringify(plain)}; rotated 30° ${JSON.stringify(rotated)}; hit-map object ${JSON.stringify(objects['s1/3'])}`);
    for (const offset of Object.values(plain.offsets)) assert.ok(Math.abs(offset) <= 2, `plain box off by ${offset} px`);
    // The box is the one around the rotated shape: the fill reaches each of its edges and not past them,
    // and covers the share of it a 30° turn leaves (about 43% for this size).
    for (const offset of Object.values(rotated.offsets)) assert.ok(Math.abs(offset) <= 2, `rotated box off by ${offset} px`);
    assert.ok(rotated.inside > 0.35 && rotated.inside < 0.55, `${Math.round(rotated.inside * 100)}% of the box has the rotated fill`);
    assert.ok(rotated.outside <= 0.02);
});
