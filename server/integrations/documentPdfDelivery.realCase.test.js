'use strict';
/**
 * The real case of a rebuilt quote (a two-page quote PDF with its company lines on top of every page, rebuilt as a
 * designed document and delivered with document_download pdf), built in code from the source's own lines and the
 * delivered PDF's text as the PDF reader gives them:
 *   - the facts are checked on the delivered PDF's own text: "Btw 21%" glued to its amount is found, and the
 *     sentence that only points to the next page is no fact, so the check is quiet (no "missing 21%");
 *   - the result says per page whether it has the header and what it holds, and that the source repeats its header
 *     on every page while this PDF shows it on page 1 only;
 *   - the PDF is named after the source with a suffix in the person's language, and a later delivery is version 2
 *     of that same name.
 *
 * Run: cd server && node --test integrations/documentPdfDelivery.realCase.test.js
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { deliverDocumentPdf } = require('./documentPdfDelivery.mts');
const { checkFacts, withoutRepeatedLines } = require('../core/documents/factsCheck.mts');
const { createOfficeTurnFiles } = require('../core/documents/officeFileVersions.mts');
const { collectChatFiles } = require('../core/documents/chatFiles.mts');

const HEAD = ['Industrieweg 14 · 3846 AB Harderwijk', 'KvK 91234567 · btw NL864209317B01', 'info@voltaris-installatie.example'];
/** The source quote's lines per page, as the PDF reader reads them. */
const SOURCE_PAGES = [
    [...HEAD, 'Offerte', 'Offertenummer: 2026-0412', 'Datum: 24 november 2026', 'Geldig tot: 24 december 2026', 'Aan', 'Bakkerij De Gouden Korst',
        't.a.v. mevrouw M. Hoekstra', 'Kerkstraat 27', '3841 CD Harderwijk', 'Vervanging groepenkast en aanleg extra groepen',
        'Omschrijving Aantal Prijs Totaal', 'Groepenkast 12 groepen, incl. frontplaat 1 € 640,00 € 640,00', 'Montage en afwerking (per uur) 6 € 58,00 € 348,00',
        'Op de volgende pagina vindt u de totalen, de betalingsvoorwaarden en de planning.'],
    [...HEAD, 'Totalen', 'Subtotaal excl. btw € 1.807,40', 'Btw 21% € 379,55', 'Totaal incl. btw € 2.186,95', 'Betalingsvoorwaarden',
        '• 40% bij opdracht, 60% binnen 14 dagen na oplevering.', 'Planning',
        'De werkzaamheden duren één werkdag en worden buiten uw bakuren uitgevoerd, bij voorkeur op een maandag.'],
];

const line = (text, size = 10) => ({ text, x: 0, endX: 100, y: 0, size, columns: false });
/** The delivered PDF: the header on page 1 only, the totals opening page 2, "Btw 21%" glued to its amount by the reader. */
const MADE_PAGES = [
    { height: 842, lines: [...HEAD.map((t) => line(t, 9)), line('Offerte', 20), line('Offertenummer: 2026-0412'), line('Datum: 24 november 2026'), line('Geldig tot: 24 december 2026'),
        line('Aan'), line('Bakkerij De Gouden Korst'), line('t.a.v. mevrouw M. Hoekstra'), line('Kerkstraat 27'), line('3841 CD Harderwijk'), line('Vervanging groepenkast en aanleg extra groepen', 13),
        line('Omschrijving Aantal Prijs Totaal'), line('Groepenkast 12 groepen, incl. frontplaat 1 € 640,00 € 640,00'), line('Montage en afwerking (per uur) 6 € 58,00 € 348,00')] },
    { height: 842, lines: [line('Totalen', 13), line('Subtotaal excl. btw € 1.807,40'), line('Btw 21%€ 379,55'), line('Totaal incl. btw € 2.186,95'), line('Betalingsvoorwaarden', 13),
        line('• 40% bij opdracht, 60% binnen 14 dagen na oplevering.'), line('Planning', 13),
        line('De werkzaamheden duren één werkdag en worden buiten uw bakuren uitgevoerd, bij voorkeur op een maandag.')] },
];

const DOC = {
    id: 'doc-q', userId: 'lid', name: 'Offerte 2026-0412 Bakkerij De Gouden Korst', docType: 'quote', bodyHtml: '<h1>Offerte</h1><p>De werkzaamheden duren één werkdag.</p>',
    settings: { basedOn: { name: 'Offerte-groepenkast.pdf', version: 1, storageKey: 'users/lid/uploads/upload_1_Offerte-groepenkast.pdf' } },
};

function world() {
    const uploads = [];
    const deps = {
        render: async () => ({ buffer: Buffer.from('%PDF-made'), inspected: null }),
        pdfFacts: async () => ({ pages: 2, pageChars: [900, 600] }),
        pages: async () => MADE_PAGES,
        sourcePages: async () => SOURCE_PAGES,
        language: async () => 'nl',
        recognise: async () => null,
        saveSettings: async () => undefined,
        sourceText: async () => withoutRepeatedLines(SOURCE_PAGES),
        documentText: (doc) => doc.bodyHtml,
        fingerprint: async (doc) => `fp-${doc.rev ?? 0}`,
        fileName: (raw) => `${String(raw)}.pdf`,
        storage: {
            isAvailable: () => true, buildKey: (u, f, n) => `users/${u}/${f}/${n}`,
            uploadFile: async (k) => { uploads.push(k); }, uploadSealedFile: async (k) => { uploads.push(k); }, buildProxyUrl: (k) => `/api/storage/file/${k}`,
        },
        limits: () => ({ maxRenders: 3, maxFactChars: 100_000 }),
        stamp: () => `s${uploads.length}`,
    };
    return { deps, ctx: { userId: 'lid', chatFiles: [], officeFiles: createOfficeTurnFiles(() => []), renders: new Map() } };
}

test('the check on the delivered PDF\'s own text is quiet: 21% is there, a pointer to the next page is no fact (G9)', () => {
    const made = MADE_PAGES.map((p) => p.lines.map((l) => l.text).join('\n')).join('\n\n');
    const result = checkFacts(withoutRepeatedLines(SOURCE_PAGES), made);
    assert.deepStrictEqual(result.missing, []);
    assert.deepStrictEqual(result.changed, []);
    assert.strictEqual(result.ok, true);
});

test('per page: header yes/no and what it holds; the source\'s repeated header is a fact; the name comes from the source (J3, G8)', async () => {
    const w = world();
    const out = /** @type {any} */ (await deliverDocumentPdf(DOC, { fileName: 'Offerte-2026-0412-Voltaris' }, w.ctx, w.deps));
    assert.strictEqual(out.pdf.name, 'Offerte-groepenkast (nieuwe opmaak).pdf', 'named after the source, not the title asked for');
    assert.strictEqual(out.check.ok, true);
    assert.strictEqual(out.check.missing, undefined);
    assert.deepStrictEqual(out.pages, [
        '1: header yes; headings: Offerte · Vervanging groepenkast en aanleg extra groepen',
        '2: header no; headings: Totalen · Betalingsvoorwaarden · Planning',
    ]);
    assert.strictEqual(out.header, 'the source repeats its header on every page; this document shows it on page 1 only (missing on page 2)');
    assert.ok(out.file.officeOf.facts.includes('missing on page 2'), 'the files list of later turns keeps it');

    const next = world();
    next.ctx.chatFiles = collectChatFiles([{ role: 'assistant', files: [out.file] }], 'lid');
    const again = /** @type {any} */ (await deliverDocumentPdf({ ...DOC, rev: 2 }, { fileName: 'Offerte-groepenkast-nieuw' }, next.ctx, next.deps));
    assert.deepStrictEqual([again.pdf.name, again.pdf.version], ['Offerte-groepenkast (nieuwe opmaak).pdf', 2], 'the next delivery is version 2 of the same file');
});
