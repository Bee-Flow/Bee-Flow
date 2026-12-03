/**
 * The fact check of a rebuilt quote beyond its amounts (./factsLabels.mts through ./factsCheck.mts): the source is a
 * two-page quote PDF as the PDF reader gives its lines (columns a tab apart, core/documents/pdfPage.mts cellText),
 * the rebuild is the delivered PDF with the differences a person found:
 *   - the e-mail address in the header wrapped over two lines: it is there, so it is not missing;
 *   - the column headers "Prijs" and "Totaal" renamed to "Prijs excl. btw" and "Totaal excl. btw";
 *   - the heading "Akkoord" and a payment condition dropped;
 *   - a box "Naam en datum" added under the second signature line, while "Voor akkoord, naam en datum:" stays.
 * Only when nothing is missing, renamed or added may the answer say "word for word".
 *
 * Run: cd server && node --test core/documents/factsLabels.test.js
 */
'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { checkFacts, withoutRepeatedLines, modelCheck, cardCheck } = require('./factsCheck.mts');
const { joinWrapped } = require('./factsLabels.mts');

const HEAD = ['Industrieweg 14 · 3846 AB Harderwijk', 'KvK 91234567 · btw NL864209317B01', 'info@voltaris-installatie.example'];
const ROWS = [
    'Inspectie bestaande meterkast\t1\t€ 85,00\t€ 85,00', 'Groepenkast 12 groepen, incl. frontplaat\t1\t€ 640,00\t€ 640,00',
    'Aardlekschakelaar 40A / 30mA\t2\t€ 72,50\t€ 145,00', 'Installatieautomaat 16A\t8\t€ 11,90\t€ 95,20', 'Installatieautomaat 25A\t3\t€ 14,75\t€ 44,25',
    'Kabel 3x2,5 mm² (per meter)\t45\t€ 1,85\t€ 83,25', 'Kabel 5x6 mm² voor oven (per meter)\t18\t€ 6,40\t€ 115,20',
    'Wandgoot en bevestigingsmateriaal\t1\t€ 96,50\t€ 96,50', 'Montage en afwerking (per uur)\t6\t€ 58,00\t€ 348,00',
    'Opleveringskeuring en rapport\t1\t€ 120,00\t€ 120,00', 'Voorrijkosten\t1\t€ 35,00\t€ 35,00',
];
const TERMS = [
    '• 40% bij opdracht, 60% binnen 14 dagen na oplevering.',
    '• Betaling op IBAN NL91 TEST 0123 4567 89 t.n.v. Voltaris Installatietechniek B.V., onder vermelding van het', 'offertenummer.',
    '• Bij overschrijding van de betalingstermijn rekenen wij de wettelijke handelsrente.',
    '• Wijzigingen in de opdracht die tot meerwerk leiden worden vooraf met u besproken.',
];
const PLANNING = ['De werkzaamheden duren één werkdag en worden buiten uw bakuren uitgevoerd, bij voorkeur op een', 'maandag. Voor de uitvoering is de stroom ongeveer vier uur onderbroken.'];

/** The source quote, line for line as the PDF reader reads Offerte-groepenkast.pdf. */
const SOURCE_PAGES = [
    [...HEAD, 'Offerte', 'Offertenummer: 2026-0412', 'Datum: 24 november 2026', 'Geldig tot: 24 december 2026', 'Aan', 'Bakkerij De Gouden Korst',
        't.a.v. mevrouw M. Hoekstra', 'Kerkstraat 27', '3841 CD Harderwijk', 'Vervanging groepenkast en aanleg extra groepen',
        'Hierbij ontvangt u onze offerte voor het vervangen van de bestaande groepenkast door een nieuwe kast met',
        'twaalf groepen, inclusief aardlekbeveiliging voor de bakoven en de koelcel.', 'Omschrijving\tAantal\tPrijs\tTotaal', ...ROWS,
        'Op de volgende pagina vindt u de totalen, de betalingsvoorwaarden en de planning.'],
    [...HEAD, 'Totalen', 'Subtotaal excl. btw\t€ 1.807,40', 'Btw 21%\t€ 379,55', 'Totaal incl. btw\t€ 2.186,95', 'Betalingsvoorwaarden', ...TERMS,
        'Planning', ...PLANNING, 'Akkoord', 'Voor akkoord, naam en datum:', 'Handtekening opdrachtgever\tJeroen van der Linden, projectleider Voltaris'],
];
const SOURCE = withoutRepeatedLines(SOURCE_PAGES);

/** The faithful rebuild: the same text, the header on one line with the e-mail address wrapped at its hyphen. */
const HEADER_WRAPPED = ['Industrieweg 14 · 3846 AB Harderwijk | KvK 91234567 | btw NL864209317B01 | info@voltaris-', 'installatie.example'];
const faithful = (head) => [
    ...head, 'Offerte', 'Offertenummer:\t2026-0412', 'Datum:\t24 november 2026', 'Geldig tot:\t24 december 2026', 'Aan', 'Bakkerij De Gouden Korst',
    't.a.v. mevrouw M. Hoekstra', 'Kerkstraat 27', '3841 CD Harderwijk', 'Vervanging groepenkast en aanleg extra groepen',
    'Hierbij ontvangt u onze offerte voor het vervangen van de bestaande groepenkast door een nieuwe kast met twaalf groepen,',
    'inclusief aardlekbeveiliging voor de bakoven en de koelcel.', 'Omschrijving\tAantal\tPrijs\tTotaal', ...ROWS,
    'Totalen', 'Subtotaal excl. btw\t€ 1.807,40', 'Btw 21%\t€ 379,55', 'Totaal incl. btw\t€ 2.186,95', 'Betalingsvoorwaarden', ...TERMS,
    'Planning', ...PLANNING, 'Akkoord', 'Voor akkoord, naam en datum:', 'Handtekening opdrachtgever\tJeroen van der Linden, projectleider Voltaris',
];

test('a rebuild that only wraps the e-mail address differently is word for word', () => {
    const out = checkFacts(SOURCE, faithful(HEADER_WRAPPED).join('\n'));
    assert.deepStrictEqual(out.missing, [], 'the wrapped address is there');
    assert.deepStrictEqual([out.ok, out.changed, out.changedLabels, out.added], [true, [], [], []]);
    assert.strictEqual(out.wordForWord, true);
    assert.strictEqual(modelCheck(out, 'Offerte-groepenkast.pdf').wordForWord, true);
});

test('renamed column headers, a dropped heading and condition and an added box are named; the answer may not say word for word', () => {
    const made = faithful(HEADER_WRAPPED)
        .map((l) => (l === 'Omschrijving\tAantal\tPrijs\tTotaal' ? 'Omschrijving\tAantal\tPrijs excl. btw\tTotaal excl. btw' : l))
        .filter((l) => l !== 'Akkoord' && !l.includes('handelsrente'))
        .flatMap((l) => (l.startsWith('Handtekening opdrachtgever') ? [l, 'Naam en datum'] : [l]));
    const out = checkFacts(SOURCE, made.join('\n'));
    assert.deepStrictEqual(out.changedLabels.map((c) => [c.text, c.now]), [['Prijs', 'Prijs excl. btw'], ['Totaal', 'Totaal excl. btw']]);
    assert.deepStrictEqual(out.missing.map((m) => m.text.trim()), ['Bij overschrijding van de betalingstermijn rekenen wij de wettelijke handelsrente.', 'Akkoord']);
    assert.deepStrictEqual(out.added.map((a) => a.text), ['Naam en datum']);
    assert.ok(!out.missing.some((m) => m.text.includes('@')), 'the wrapped e-mail address is not missing');
    assert.deepStrictEqual([out.ok, out.wordForWord], [false, false]);

    const model = modelCheck(out, 'Offerte-groepenkast.pdf');
    assert.strictEqual(model.wordForWord, false);
    assert.deepStrictEqual(model.changedLabels, ['Prijs → Prijs excl. btw', 'Totaal → Totaal excl. btw']);
    assert.deepStrictEqual(model.added, ['Naam en datum']);
    assert.ok(model.summary.endsWith('not word for word.'), model.summary);

    const card = cardCheck(out, 'Offerte-groepenkast.pdf');
    assert.deepStrictEqual(card.counts, { missing: 2, changed: 0, changedLabels: 2, added: 1, reworded: 0 });
    assert.strictEqual(card.wordForWord, false);
});

test('a word cut at the line end is read whole when the other text has it whole', () => {
    assert.strictEqual(joinWrapped('mail info@voltaris-\ninstallatie.example now', 'info@voltaris-installatie.example'), 'mail info@voltaris-installatie.example now');
    assert.strictEqual(joinWrapped('de nieuwe groepen-\nkast', 'een groepenkast'), 'de nieuwe groepenkast');
    assert.strictEqual(joinWrapped('Noord-\nHolland en meer', 'Noord-Holland'), 'Noord-Holland en meer');
    assert.strictEqual(joinWrapped('twee\nregels', 'twee regels'), 'twee\nregels', 'two whole words stay on their lines');
});

test('a merged line of two source cells and a new subtitle are not renamed labels', () => {
    const out = checkFacts('Offerte\nOffertenummer: 2026-0412\nPrijs\tAantal', 'Offerte\tOffertenummer: 2026-0412\nOfferte groepenkast\nPrijs\tAantal');
    assert.deepStrictEqual(out.changedLabels, []);
    assert.deepStrictEqual(out.missing, []);
    assert.deepStrictEqual(out.added.map((a) => a.text), ['Offerte groepenkast']);
});
