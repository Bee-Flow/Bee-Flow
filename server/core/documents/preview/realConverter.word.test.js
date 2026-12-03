'use strict';
/**
 * A Word file end to end with the real document converter (opt-in: OFFICE_TEST_SOFFICE=<a soffice
 * binary>; the pieces in ./realConverter.testkit.js):
 *
 *   1. a realistic Dutch document (a header with a logo, headings, a numbered list, a table, a long
 *      paragraph that wraps, a long compound word with soft hyphens in a narrow cell, and direct
 *      formatting all over);
 *   2. a "tidy up" through office_edit (Normal and Heading 1 set, direct formatting cleared);
 *   3. the new version's PDF through GET /api/file-previews, and its text layer read with pdf.js;
 *   4. five quotes a person could select on those pages (a heading, a list item, a table cell, a
 *      line of a paragraph that wraps, a line that ends in a hyphenation), each mapped through the
 *      turn's selection (docx.quotes, then docx.selection) to the paragraph that holds it;
 *   5. what the model reads in such a turn: the selection block of two items, the inspect and the
 *      edit results.
 *
 * Hits and misses, and the characters, are printed as test diagnostics.
 *
 * Run: cd server && OFFICE_TEST_SOFFICE=/path/to/soffice node --test core/documents/preview/realConverter.word.test.js
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { logoPng } = require('../../../testUtils/pagePictureFixtures.mts');
const { runOoxmlJobInProcess } = require('../ooxml/worker.mts');
const { openPackage } = require('../ooxml/package.mts');
const { openDocx } = require('../ooxml/docx/model.mts');
const { storiesOf } = require('./docxQuotes.mts');
const { resolveFileSelection } = require('../../../usecases/ai/directChat/fileSelection.mts');
const { selectionDeps } = require('../../../usecases/ai/directChat/fileSelection.testkit.js');
const { modelCopyOf } = require('../../../usecases/ai/directChat/toolModelCopy.mts');
const { skip, startConverter, harness, pdfThroughRoute, textLayer } = require('./realConverter.testkit');

const SHY = '­';
const LONG_WORD = `Arbeids${SHY}ongeschiktheids${SHY}verzekerings${SHY}premie`;
const INTRO = 'Hierbij ontvangt u onze offerte voor het jaarlijkse onderhoud van de elektrische installatie in uw pand aan de Keizersgracht, inclusief de controle van alle groepen, aardlekschakelaars en de meterkast, zoals besproken tijdens ons bezoek van vorige week.';

/** The document: what a person sends to have it tidied up. */
async function dutchOffer() {
    const d = require('docx');
    const cell = (text, width = 3000) => new d.TableCell({ width: { size: width, type: d.WidthType.DXA }, children: [new d.Paragraph(text)] });
    const messy = (text) => new d.Paragraph({ children: [new d.TextRun({ text, font: 'Comic Sans MS', size: 23, color: '7F3F00' })] });
    const doc = new d.Document({
        numbering: { config: [{ reference: 'stappen', levels: [{ level: 0, format: d.LevelFormat.DECIMAL, text: '%1.', alignment: d.AlignmentType.START }] }] },
        sections: [{
            headers: { default: new d.Header({ children: [new d.Paragraph({ children: [new d.ImageRun({ type: 'png', data: logoPng(), transformation: { width: 120, height: 48 } })] })] }) },
            children: [
                new d.Paragraph({ heading: d.HeadingLevel.HEADING_1, children: [new d.TextRun({ text: 'Offerte onderhoud elektrische installatie', font: 'Arial Black' })] }),
                messy(INTRO),
                new d.Paragraph({ heading: d.HeadingLevel.HEADING_2, text: 'Werkzaamheden' }),
                new d.Paragraph({ numbering: { reference: 'stappen', level: 0 }, text: 'Controle van de groepenkast en de aardlekschakelaars' }),
                new d.Paragraph({ numbering: { reference: 'stappen', level: 0 }, text: 'Vervangen van defecte onderdelen na overleg' }),
                new d.Paragraph({ numbering: { reference: 'stappen', level: 0 }, text: 'Rapportage aan de beheerder van het pand' }),
                new d.Paragraph({ heading: d.HeadingLevel.HEADING_2, text: 'Kosten' }),
                new d.Table({ rows: [
                    new d.TableRow({ children: [cell('Omschrijving'), cell('Aantal'), cell('Bedrag')] }),
                    new d.TableRow({ children: [cell('Groepenkast vervangen'), cell('1'), cell('€ 1.975,30')] }),
                    new d.TableRow({ children: [cell('Aardlekschakelaar'), cell('4'), cell('€ 312,00')] }),
                ] }),
                messy('De premie voor de verzekering staat los van deze offerte:'),
                new d.Table({ rows: [new d.TableRow({ children: [cell(LONG_WORD, 1500)] })] }),
                messy('Wij danken u voor het vertrouwen en zien uw reactie graag tegemoet.'),
            ],
        }],
    });
    return d.Packer.toBuffer(doc);
}

const TIDY = [
    { op: 'set_style', style: 'Normal', font: 'minor', size: 11, spaceAfter: 8, lineSpacing: 1.15 },
    { op: 'set_style', style: 'Heading1', font: 'major', size: 18, color: 'accent1' },
    { op: 'clear_direct_formatting', match: { all: true } },
];

/** The paragraph ref of a version whose text holds `anchor` (the soft hyphens left out). */
async function refHolding(bytes, anchor) {
    const stories = storiesOf(openDocx(await openPackage(bytes)));
    const found = stories.flatMap((s) => s.paragraphs).find((p) => p.text.split(SHY).join('').includes(anchor));
    return found ? found.ref : null;
}

/** The five quotes, as a person would select them on the pages of the text layer. */
function quotesFrom(pages) {
    const lines = pages.flatMap((p) => p.lines.map((l) => ({ ...l, page: p.page })));
    const line = (test) => lines.find((l) => test(l.text));
    const item = (test) => {
        for (const l of lines) for (const i of l.items) if (test(i.str)) return { page: l.page, text: i.str };
        return null;
    };
    const heading = line((t) => t.trim() === 'Werkzaamheden');
    const listItem = line((t) => t.includes('Vervangen van defecte'));
    const tableCell = item((s) => s.includes('1.975,30'));
    const wrapped = line((t) => t.startsWith('Hierbij ontvangt'));
    const hyphenated = line((t) => t.trim().startsWith('Arbeids') && t.trim().endsWith('-'));
    return [
        { what: 'heading', anchor: 'Werkzaamheden', at: heading },
        { what: 'list item', anchor: 'Vervangen van defecte onderdelen', at: listItem },
        { what: 'table cell', anchor: '€ 1.975,30', at: tableCell },
        { what: 'a line of a paragraph that wraps', anchor: 'Hierbij ontvangt u onze offerte', at: wrapped },
        { what: 'a line ending in a hyphenation', anchor: 'Arbeidsongeschiktheids', at: hyphenated },
    ];
}

test('Word: a tidied-up document, its preview, and five quotes from its text layer mapped to paragraphs', { skip, timeout: 600_000 }, async (t) => {
    const started = await startConverter(t);
    const h = await harness(t, started.client);
    const name = 'Offerte onderhoud.docx';
    const upload = h.kit.upload(name, await dutchOffer());
    const turn = { ...h.kit.turn([{ role: 'user', attachments: [upload] }]), conversationId: 'conv-word' };

    const inspected = await h.kit.inspect(turn, { file: { name }, view: 'styles' });
    assert.equal(inspected.error, undefined, inspected.error);
    const edited = await h.kit.edit(turn, { file: { name }, operations: TIDY });
    assert.equal(edited.error, undefined, edited.error);
    const v2 = h.kit.bytesOf(edited.file);
    const key = edited.file.officeOf.storageKey;

    const { pdf, answers } = await pdfThroughRoute(h, key, v2, 'docx');
    const pages = await textLayer(pdf);
    t.diagnostic(`preview: ${pages.length} pages; route ${answers.join(' → ')}`);
    t.diagnostic(`text layer lines: ${JSON.stringify(pages.map((p) => p.lines.map((l) => l.text)))}`);

    const files = h.kit.nextTurn(turn).chatFiles;
    const report = [];
    for (const q of quotesFrom(pages)) {
        const expected = await refHolding(v2, q.anchor);
        if (!q.at) { report.push({ what: q.what, hit: false, why: 'not found in the text layer' }); continue; }
        const out = await resolveFileSelection({ name, version: 2, pageCount: pages.length, items: [{ page: q.at.page, quote: q.at.text }] },
            { chatFiles: files, userId: h.kit.userId }, selectionDeps(async () => v2));
        const got = out ? out.stored.items : [];
        report.push({ what: q.what, quote: q.at.text, page: q.at.page, expected, got, hit: got.length === 1 && got[0] === expected });
    }
    t.diagnostic(`quotes: ${JSON.stringify(report)}`);
    t.diagnostic(`hits ${report.filter((r) => r.hit).length} of ${report.length}`);

    // The model's side of such a turn: two items selected, then the edit.
    const two = quotesFrom(pages).filter((q) => q.at).slice(0, 2).map((q) => ({ page: q.at.page, quote: q.at.text }));
    const selection = await resolveFileSelection({ name, version: 2, pageCount: pages.length, items: two }, { chatFiles: files, userId: h.kit.userId }, selectionDeps(async () => v2));
    const chars = {
        selectionBlock: selection.block.length, stub: selection.stored.stub,
        inspect: modelCopyOf(inspected, true).length, edit: modelCopyOf(edited, true).length,
    };
    t.diagnostic(`model text (Word): ${JSON.stringify(chars)}`);
    t.diagnostic(`selection block:\n${selection.block}`);
    t.diagnostic(`edit answer: ${modelCopyOf(edited, true)}`);
    assert.ok(report.filter((r) => r.hit).length >= 4, JSON.stringify(report));
    assert.ok(pages.length >= 1);
    assert.ok((await runOoxmlJobInProcess({ handler: 'docx.quotes', buffer: v2, args: { quotes: [] } })).result.known.length === 0);
});
