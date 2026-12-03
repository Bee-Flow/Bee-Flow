/**
 * Layout facts from the finished PDF's text: a page header that runs into the page's first heading, and an e-mail
 * address cut over two lines. The lines are what the PDF reader gives for the delivered quote where both happened
 * (the header's address wrapped at the hyphen of the address and its second line lies over "Betalingsvoorwaarden").
 *
 * Run: cd server && node --test core/documents/render/pdfTextLayout.test.js
 */
'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { bandOverlaps, wrappedAddresses, linesCross } = require('./pdfTextLayout.mts');

const line = (text, x, endX, y, size = 9) => ({ text, x, endX, y, size, columns: false });
const HEADER_TEXT = 'Voltaris Installatietechniek Industrieweg 14 · 3846 AB Harderwijk | KvK 91234567 | btw NL864209317B01 | info@voltaris-installatie.example';

const page2 = {
    height: 842,
    lines: [
        line('Voltaris', 57, 130, 790, 20),
        line('Industrieweg 14 · 3846 AB Harderwijk | KvK 91234567 | btw NL864209317B01 | info@voltaris-', 57, 520, 760),
        line('installatie.example', 57, 140, 750),
        line('Betalingsvoorwaarden', 57, 190, 744, 11),
        line('40% bij opdracht, 60% binnen 14 dagen na oplevering.', 66, 380, 728),
    ],
};

test('a header line over the first heading is named with the page; the header itself crossing nothing is quiet', () => {
    const warnings = bandOverlaps([page2], HEADER_TEXT);
    assert.equal(warnings.length, 1);
    assert.ok(warnings[0].startsWith("Page header runs into the text on page 1: 'installatie.example' overlaps 'Betalingsvoorwaarden'"), warnings[0]);
    const roomy = { height: 842, lines: page2.lines.map((l) => (l.text === 'Betalingsvoorwaarden' || l.text.startsWith('40%') ? { ...l, y: l.y - 30 } : l)) };
    assert.deepStrictEqual(bandOverlaps([roomy], HEADER_TEXT), []);
    assert.deepStrictEqual(bandOverlaps([page2], ''), [], 'no lifted header: nothing to say');
});

test('lines of running text one under the other do not cross', () => {
    assert.equal(linesCross(line('Regel een van de tekst', 57, 300, 700, 10), line('Regel twee van de tekst', 57, 300, 688, 10)), false);
    assert.equal(linesCross(line('24 november 2026', 300, 380, 700, 9), line('Kerkstraat 27', 330, 390, 701, 9)), true);
});

test('an e-mail address cut at the line end is named once; a whole one is not', () => {
    const warnings = wrappedAddresses([page2, page2]);
    assert.deepStrictEqual(warnings, ["E-mail address cut over two lines on page 1: 'info@voltaris-' / 'installatie.example'. Keep it on one line: white-space: nowrap on it, or give its column more room."]);
    assert.deepStrictEqual(wrappedAddresses([{ height: 842, lines: [line('Mail info@voltaris-installatie.example', 57, 300, 700), line('Next', 57, 90, 690)] }]), []);
});
