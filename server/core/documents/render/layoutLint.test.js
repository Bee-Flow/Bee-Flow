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
const raw = (over) => ({ ...A4, height: 1800, overflow: [], clipped: [], images: [], rows: [], breaks: [], ...over });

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

test('a row of one line is moved to the next page whole, so it is never named', () => {
    const rows = [
        { what: 'tr "Fase 28"', top: 985, bottom: 1015, avoid: false, lineH: 20 },
        { what: 'tr "Twee regels"', top: 980, bottom: 1030, avoid: false, lineH: 20 },
    ];
    const lines = layoutWarnings(raw({ rows }), null);
    assert.deepStrictEqual(lines.length, 1);
    assert.ok(lines[0].includes('tr "Twee regels"'));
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
    assert.ok(lines[3].includes('img.logo') && lines[3].includes('at most 120 px'));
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
    assert.deepStrictEqual(out, { contentW: 600, contentH: 900, height: 0, overflow: [{ what: '', by: 0 }], clipped: [], images: [], rows: [], breaks: [1, 0] });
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
