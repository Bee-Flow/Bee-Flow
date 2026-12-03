/**
 * Layout lint of a designed document (core/documents/render/layoutLint.mts): the page's measurements and the PDF's
 * pages as short lines a model without vision can act on. The in-page script itself needs Chromium; here the
 * analysis runs on measurements as the script returns them.
 */

'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const { layoutWarnings, pageStarts, lastPageWarning, rawLayoutOf, probeLayout, MEASURE_SCRIPT } = require('./layoutLint.mts');

const A4 = { contentW: 680, contentH: 1000 };
const raw = (over) => ({ ...A4, height: 1800, overflow: [], outside: [], clipped: [], images: [], rows: [], breaks: [], overlaps: [], blocks: [], footerChars: 0, ...over });

test('pages follow the content height, and a forced break starts a page early', () => {
    assert.deepStrictEqual(pageStarts(2500, 1000, []), [1000, 2000]);
    assert.deepStrictEqual(pageStarts(2500, 1000, [600]), [600, 1600]);
    assert.deepStrictEqual(pageStarts(900, 1000, []), []);
});

test('a table row across a page break is named; a row kept whole is not', () => {
    const rows = [
        { what: 'tr "Beltrafo 1"', top: 980, bottom: 1030, avoid: false },
        { what: 'tr "Montage"', top: 990, bottom: 1040, avoid: true },
    ];
    const lines = layoutWarnings(raw({ rows }), null);
    assert.deepStrictEqual(lines.length, 1);
    assert.ok(lines[0].includes('tr "Beltrafo 1"') && lines[0].includes('page 1 to 2'));
});

test('a row of one line is never named as split: the renderer moves it to the next page whole', () => {
    const one = { what: 'tr "Kabel 3x2,5"', top: 990, bottom: 1015, avoid: false, lineH: 15 };
    const two = { what: 'tr "Montage en afwerking"', top: 990, bottom: 1040, avoid: false, lineH: 15 };
    assert.deepStrictEqual(layoutWarnings(raw({ rows: [one] }), null), []);
    assert.match(layoutWarnings(raw({ rows: [two] }), null)[0], /tr "Montage en afwerking"/);
});

test('too wide, cut off, a picture wider than the page and a logo shown larger than its pixels', () => {
    const lines = layoutWarnings(raw({
        overflow: [{ what: 'table.lines "Omschrijving"', by: 42 }],
        clipped: [{ what: 'div.box "Voorwaarden"' }],
        images: [{ what: 'img.photo', width: 900, natural: 2000 }, { what: 'img.logo', width: 300, natural: 120 }, { what: 'img.ok', width: 100, natural: 300 }],
    }), null);
    assert.strictEqual(lines.length, 4);
    assert.ok(lines[0].startsWith('Wider than the page by 42 px: table.lines'));
    assert.ok(lines[1].startsWith('Cut off: div.box'));
    assert.ok(lines[2].includes('img.photo'));
    assert.ok(lines[3].includes('img.logo') && lines[3].includes('at most 96 px'));
});

test('a picture is soft when it prints below 120 pixels per inch, also when it is shown at its own size', () => {
    const soft = (width, natural) => layoutWarnings(raw({ images: [{ what: 'img.logo', width, natural }] }), null);
    assert.strictEqual(soft(125, 600).length, 0, '600 px over 125 CSS px: sharp');
    assert.strictEqual(soft(125, 125).length, 1, 'at its own size it is 96 ppi: soft in print');
    assert.match(soft(125, 125)[0], /about 96 pixels per inch.*at most 100 px/);
    assert.strictEqual(soft(125, 160).length, 0, '123 ppi');
    assert.strictEqual(soft(20, 20).length, 0, 'an icon is not a print picture');
});

test('text of two blocks that cross is named by both texts', () => {
    const lines = layoutWarnings(raw({ overlaps: [{ a: 'Offerte', b: 'Offertenummer', kind: 'overlap', by: 9, top: 70 }] }), null);
    assert.strictEqual(lines.length, 1);
    assert.match(lines[0], /^'Offerte' overlaps 'Offertenummer' by 9 px\./);
    assert.match(lines[0], /gap|flex-shrink|separate/);
});

test('text of two blocks that touch with no space between is named too', () => {
    const lines = layoutWarnings(raw({ overlaps: [{ a: 'Offerte', b: 'Offertenummer', kind: 'touch', by: 0, top: 70 }] }), null);
    assert.match(lines[0], /^'Offerte' touches 'Offertenummer' with no space between\./);
    assert.match(lines[0], /width: auto/);
});

test('at most three overlaps are named, crossing before touching', () => {
    const overlaps = [
        { a: 't1', b: 't2', kind: 'touch', by: 0, top: 1 }, { a: 'o1', b: 'o2', kind: 'overlap', by: 3, top: 2 },
        { a: 'o3', b: 'o4', kind: 'overlap', by: 8, top: 3 }, { a: 'o5', b: 'o6', kind: 'overlap', by: 5, top: 4 }, { a: 'o7', b: 'o8', kind: 'overlap', by: 4, top: 5 },
    ];
    const lines = layoutWarnings(raw({ overlaps }), null);
    assert.strictEqual(lines.length, 3);
    assert.ok(lines.every((l) => l.includes('overlaps')));
});

test('one text touching two others is named once', () => {
    const lines = layoutWarnings(raw({ overlaps: [
        { a: 'Offerte', b: 'Offertenummer', kind: 'touch', by: 0, top: 70 }, { a: 'Offerte', b: 'Datum', kind: 'touch', by: 0, top: 70 },
    ] }), null);
    assert.strictEqual(lines.length, 1);
});

test('a block whose class merely contains the letters of "sign" is not the signature block', () => {
    const blocks = [{ what: 'div.a', chars: 1500 }, { what: 'div.design-notes "Ontwerp"', chars: 90 }];
    const lines = layoutWarnings(raw({ blocks }), { pages: 2, pageChars: [1500, 90] });
    assert.doesNotMatch(lines[0], /signature/);
    const heading = layoutWarnings(raw({ blocks: [{ what: 'div.a', chars: 1500 }, { what: 'div.box "Akkoord"', chars: 90 }] }), { pages: 2, pageChars: [1500, 90] });
    assert.match(heading[0], /signature block/);
});

test('an element that starts left of the paper is named', () => {
    const lines = layoutWarnings(raw({ outside: [{ what: 'div.banner "Nieuw"', by: 60 }] }), null);
    assert.match(lines[0], /Starts 60 px left of the page: div\.banner/);
});

test('the last page names the block that sits alone on it, the signature block first', () => {
    const blocks = [
        { what: 'header.letterhead', chars: 160 }, { what: 'table.lines', chars: 900 }, { what: 'div.two', chars: 600 },
        { what: 'section.sign "Akkoord"', chars: 210 },
    ];
    const lines = layoutWarnings(raw({ blocks, footerChars: 130 }), { pages: 2, pageChars: [1900, 330] });
    assert.strictEqual(lines.length, 1);
    assert.match(lines[0], /^Page 2 holds only the signature block: section\.sign "Akkoord"/);
    assert.match(lines[0], /keep the block before it with it|fits on 1 page|move/i);
});

test('a last page of one ordinary block is named without calling it a signature', () => {
    const blocks = [{ what: 'div.a', chars: 1500 }, { what: 'p.note "Let op"', chars: 90 }];
    const lines = layoutWarnings(raw({ blocks }), { pages: 2, pageChars: [1500, 90] });
    assert.match(lines[0], /^Page 2 holds only p\.note "Let op"/);
});

test('a fuller last page, or one that cannot be told apart, gets no name', () => {
    const blocks = [{ what: 'div.a', chars: 1000 }, { what: 'div.b', chars: 800 }, { what: 'div.c', chars: 700 }];
    assert.deepStrictEqual(layoutWarnings(raw({ blocks }), { pages: 2, pageChars: [1500, 1300] }), []);
    const none = layoutWarnings(raw({ blocks: [] }), { pages: 2, pageChars: [1500, 200] });
    assert.match(none[0], /last page \(2\) holds only 200 characters/);
});

test('an empty or almost empty last page, from the PDF', () => {
    assert.match(lastPageWarning({ pages: 3, pageChars: [2000, 1800, 0] }), /last page \(3\) is empty/);
    assert.match(lastPageWarning({ pages: 2, pageChars: [2000, 40] }), /holds only 40 characters.*fits on 1 page\./);
    assert.strictEqual(lastPageWarning({ pages: 2, pageChars: [2000, 900] }), null);
    assert.strictEqual(lastPageWarning({ pages: 1, pageChars: [10] }), null);
    assert.deepStrictEqual(layoutWarnings(null, { pages: 2, pageChars: [2000, 0] }).length, 1);
});

test('what the page answers is checked field by field', () => {
    assert.strictEqual(rawLayoutOf(null), null);
    assert.strictEqual(rawLayoutOf({ contentW: 0, contentH: 10 }), null);
    const out = rawLayoutOf({ contentW: 600, contentH: 900, height: 'x', overflow: [{ what: 5, by: 'y' }, null], rows: 'no', breaks: [1, 'b'] });
    assert.deepStrictEqual(out, { contentW: 600, contentH: 900, height: 0, overflow: [{ what: '', by: 0 }], outside: [], clipped: [], images: [], rows: [], breaks: [1, 0], overlaps: [], blocks: [], footerChars: 0, small: [], labels: [], header: null });
    assert.deepStrictEqual(rawLayoutOf({ contentW: 600, contentH: 900, rows: [{ what: 'tr', top: 1, bottom: 2, lineH: 'x' }] }).rows, [{ what: 'tr', top: 1, bottom: 2, avoid: false, lineH: 0 }]);
});

test('the probe asks for print media and runs one script; a page that fails gives no measurements', async () => {
    const calls = [];
    const page = {
        emulateMedia: async (o) => { calls.push(['media', o.media]); },
        evaluate: async (script) => { calls.push(['evaluate', script === MEASURE_SCRIPT]); return raw({}); },
    };
    assert.deepStrictEqual((await probeLayout(page)).contentW, 680);
    assert.deepStrictEqual(calls, [['media', 'print'], ['evaluate', true]]);
    assert.strictEqual(await probeLayout({ evaluate: async () => { throw new Error('closed'); } }), null);
});

test('the in-page script is valid JavaScript', () => {
    assert.doesNotThrow(() => new Function(MEASURE_SCRIPT));
});

test('text below 8 pt is named with its size and what to set', () => {
    const lines = layoutWarnings(raw({ small: [{ text: 'Offertenummer', pt: 6 }, { text: 'Datum', pt: 6 }, { text: 'Geldig tot', pt: 7.2 }] }), null);
    assert.strictEqual(lines.length, 2, 'the smallest two');
    assert.match(lines[0], /^'Offertenummer' is 6 pt: too small to read in print\. Set it to at least 8 pt/);
    assert.match(lines[1], /^'Datum' is 6 pt/);
});

test('a label far from its value is named with the distance and the class that fixes it', () => {
    const lines = layoutWarnings(raw({ labels: [{ label: 'Offertenummer', value: '2026-0412', mm: 86 }] }), null);
    assert.match(lines[0], /^'Offertenummer' sits 86 mm from its value '2026-0412'\./);
    assert.match(lines[0], /doc-meta/);
});

test('a page answer without small or labels (an older probe) still gives warnings', () => {
    const { small, labels, header, ...older } = raw({ overflow: [{ what: 'div.x', by: 5 }] });
    assert.strictEqual(layoutWarnings(older, null).length, 1);
});

test('every kind of warning says what to change', () => {
    const lines = layoutWarnings(raw({
        overflow: [{ what: 'table.a', by: 40 }], outside: [{ what: 'div.b', by: 9 }], clipped: [{ what: 'div.c' }],
        images: [{ what: 'img.d', width: 900, natural: 2000 }], overlaps: [{ a: 'A', b: 'B', kind: 'overlap', by: 4, top: 1 }],
        rows: [{ what: 'tr "R"', top: 980, bottom: 1060, avoid: false, lineH: 15 }],
        small: [{ text: 'Klein', pt: 6 }], labels: [{ label: 'Datum', value: '1 mei', mm: 90 }],
    }), { pages: 2, pageChars: [2000, 0] });
    assert.ok(lines.length >= 7);
    for (const line of lines) assert.match(line, /\b(Set|Make|Remove|Give|Add|Separate|Keep|Show|Put|Tighten|Use)\b/, line);
    for (const line of lines) assert.ok(line.length <= 260, `short enough to read: ${line}`);
});
