/**
 * The fact check of a rebuilt document (core/documents/factsCheck.mts): every amount, name, date and condition of
 * the source must be in the new text. Pure: two texts in, a report out.
 */

'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const { checkFacts, withoutRepeatedLines, modelCheck } = require('./factsCheck.mts');
const { numberKey, scanFacts } = require('./factsScan.mts');

const QUOTE = [
    'Offerte',
    'Opdrachtgever: Jan Visser, Lindelaan 50, 1234 AB Voorbeeldstad, 0612345678, jan@example.nl',
    'Datum: 2 december 2026',
    'Werkzaamheden: plaatsen nieuwe dubbele Merkx groepenkast met 3-fase hoofdschakelaar.',
    'Excl. btw € 1.632,48',
    'Totaal incl. btw € 1.975,30',
    'Betaling binnen 14 dagen op NL91 ABNA 0417 1643 00 onder vermelding van het offertenummer.',
    'De werkzaamheden worden binnen de normale werktijden van Volt Elektro uitgevoerd.',
    'De meterkast is leeg bij aankomst en goed bereikbaar voor de monteur.',
].join('\n');

test('a rebuilt quote with everything in another order: nothing missing', () => {
    const rebuilt = [
        'OFFERTE Vervangen groepenkast',
        'De meterkast is leeg bij aankomst en goed bereikbaar voor de monteur.',
        'Totaal incl. btw € 1.975,30 (excl. btw € 1.632,48)',
        'Werkzaamheden: plaatsen nieuwe dubbele Merkx groepenkast met 3-fase hoofdschakelaar.',
        'De werkzaamheden worden binnen de normale werktijden van Volt Elektro uitgevoerd.',
        'Betaling binnen 14 dagen op NL91 ABNA 0417 1643 00 onder vermelding van het offertenummer.',
        'Datum 02-12-2026 · Opdrachtgever Jan Visser, Lindelaan 50, 1234AB Voorbeeldstad, 06-12345678, jan@example.nl',
    ].join('\n');
    const out = checkFacts(QUOTE, rebuilt);
    assert.deepStrictEqual([out.ok, out.missing, out.changed, out.placeholders], [true, [], [], []]);
    assert.strictEqual(out.kept, out.facts);
    assert.ok(out.facts >= 12, `counted ${out.facts} facts`);
    assert.strictEqual(out.sentencesKept, out.sentences);
});

test('Dutch and English notation of one amount are the same amount', () => {
    assert.strictEqual(numberKey('€1975.30'), numberKey('1.975,30'));
    assert.strictEqual(numberKey('1,975.30'), numberKey('1975,3'));
    assert.strictEqual(numberKey('€ 1.975,-'), numberKey('1975'));
    assert.notStrictEqual(numberKey('1.975,00'), numberKey('1.975,30'));
    const out = checkFacts('Het totaal is €1975.30 inclusief btw.', 'Totaal inclusief btw: 1.975,30');
    assert.deepStrictEqual([out.ok, out.missing, out.changed], [true, [], []]);
});

test('an amount that came out different is reported as changed, with what it is now', () => {
    const out = checkFacts('Totaal incl. btw € 1.975,30', 'Totaal incl. btw € 1.975,00');
    assert.strictEqual(out.ok, false);
    assert.deepStrictEqual(out.changed.map((c) => [c.kind, c.text, c.now]), [['amount', '€ 1.975,30', '€ 1.975,00']]);
    assert.deepStrictEqual(out.missing, []);
});

test('a condition that was left out is missing; a reworded one is reported as such', () => {
    const rebuilt = QUOTE.split('\n').filter((line) => !line.startsWith('De meterkast')).join('\n')
        .replace('De werkzaamheden worden binnen de normale werktijden van Volt Elektro uitgevoerd.', 'Volt Elektro voert het werk uit in de normale werktijden, zoals afgesproken in het gesprek.');
    const out = checkFacts(QUOTE, rebuilt);
    assert.strictEqual(out.ok, false);
    const missing = out.missing.filter((m) => m.kind === 'sentence').map((m) => m.text);
    assert.deepStrictEqual(missing, ['De meterkast is leeg bij aankomst en goed bereikbaar voor de monteur.']);
    assert.strictEqual(out.reworded.length, 1);
    assert.ok(out.reworded[0].text.startsWith('De werkzaamheden worden binnen'));
});

test('a privacy placeholder left in the new text is an error', () => {
    const out = checkFacts('Geachte Jan Visser,', 'Geachte [person_1], Jan Visser');
    assert.strictEqual(out.ok, false);
    assert.deepStrictEqual(out.placeholders, ['[person_1]']);
});

test('a name or code that is gone is missing; one that appears less often is noted, not an error', () => {
    const out = checkFacts('Wij plaatsen een Merkx kast. Merk Merkx, type B16.', 'Wij plaatsen een kast van Merkx.');
    assert.deepStrictEqual(out.missing.map((m) => [m.kind, m.text]), [['code', 'B16']]);
    assert.deepStrictEqual(out.fewer.map((m) => [m.text, m.count, m.nowCount]), [['Merkx', 2, 1]]);
});

test('facts are found across Dutch and English writing', () => {
    const facts = scanFacts('Contact: +31 6 1234 5678 or info@acme.example, 21% VAT, due December 2, 2026, IBAN NL91ABNA0417164300, 1234 AB.');
    const kinds = Object.fromEntries(facts.map((f) => [f.kind, f.key]));
    assert.strictEqual(kinds.phone, '0612345678');
    assert.strictEqual(kinds.email, 'info@acme.example');
    assert.strictEqual(kinds.percent, '21%');
    assert.strictEqual(kinds.date, '2026-12-02');
    assert.strictEqual(kinds.iban, 'NL91ABNA0417164300');
    assert.strictEqual(kinds.postcode, '1234AB');
    assert.ok(!facts.some((f) => f.kind === 'name' && f.key === 'contact'), 'a word at the start of a sentence is not a name');
});

test('a running footer on every page of the source counts once', () => {
    const text = withoutRepeatedLines([['Offerte', 'Volt Elektro · Voorbeeldstad'], ['Voorwaarden', 'Volt Elektro · Voorbeeldstad']]);
    assert.strictEqual(text.split('Volt Elektro').length - 1, 1);
});

test('a source without text checks nothing and says so', () => {
    const out = checkFacts('   ', 'Totaal € 10,00');
    assert.deepStrictEqual([out.ok, out.sourceEmpty, out.facts], [true, true, 0]);
});

test('the model reads a compact result with the values to fix', () => {
    const out = checkFacts('Totaal incl. btw € 1.975,30. Betaal binnen 14 dagen aan Jan Visser.', 'Totaal incl. btw € 1.975,00. Betaal binnen veertien dagen.');
    const compact = modelCheck(out, 'Offerte.pdf');
    assert.strictEqual(compact.ok, false);
    assert.ok(compact.summary.includes('Offerte.pdf'));
    assert.ok(compact.changed.includes('€ 1.975,30 → € 1.975,00'));
    assert.ok(compact.missing.includes('Visser'));
    assert.ok(JSON.stringify(compact).length < 800);
});
