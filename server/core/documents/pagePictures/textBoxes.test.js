// @typecheck
/**
 * Where a value sits in a page's text layer (./textBoxes.mts): plain string search, whole items.
 *
 * Run: cd server && node --test core/documents/pagePictures/textBoxes.test.js
 */

'use strict';

const test = require('node:test');
const assert = require('node:assert');
const { itemBox, pageTextOf, locate, boxesOf, textsNear } = require('./textBoxes.mts');

/** @param {string} s @param {number} x0 @param {number} y0 @param {boolean} [eol] */
const item = (s, x0, y0, eol = false) => ({ s, box: /** @type {[number, number, number, number]} */ ([x0, y0, x0 + 0.1, y0 + 0.02]), eol });

test('a value in one item, case and spacing aside, on word boundaries only', () => {
    const text = pageTextOf([item('Client:  JAN  jansen', 0.1, 0.1, true), item('Januari', 0.1, 0.2)]);
    assert.deepStrictEqual(locate(text, 'Jan Jansen'), [[0]]);
    assert.deepStrictEqual(locate(text, 'Jan'), [[0]], '"Jan" inside "Januari" is not a hit');
});

test('a value split over items is found through its letters and digits', () => {
    const text = pageTextOf([item('NL91', 0.1, 0.1), item('ABNA', 0.2, 0.1), item('0417', 0.3, 0.1), item('164300', 0.4, 0.1)]);
    assert.deepStrictEqual(locate(text, 'NL91 ABNA 0417 1643 00'), [[0, 1, 2, 3]]);
    const odd = pageTextOf([item('Jan', 0.1, 0.1), item('sen', 0.15, 0.1)]);
    assert.deepStrictEqual(locate(odd, 'Jansen'), [[0, 1]]);
});

test('every occurrence, and nothing for an absent value', () => {
    const text = pageTextOf([item('mail jan@x.nl', 0.1, 0.1, true), item('cc jan@x.nl', 0.1, 0.3)]);
    assert.deepStrictEqual(locate(text, 'jan@x.nl'), [[0], [1]]);
    assert.deepStrictEqual(locate(text, 'piet@x.nl'), []);
});

test('items on one line become one box; boxes from transforms follow the displayed page', () => {
    const items = [item('Jan', 0.1, 0.1), item('Jansen', 0.25, 0.1), item('next line', 0.1, 0.3)];
    assert.deepStrictEqual(boxesOf(items, [0, 1, 2]).length, 2);
    // A 10 pt run 50 pt wide at (100, 700) on a 600×800 page, the y axis flipped as pdf.js does.
    const box = itemBox([10, 0, 0, 10, 100, 700], 50, (x, y) => [x, 800 - y], 600, 800);
    assert.ok(box);
    const [x0, y0, x1, y1] = /** @type {number[]} */ (box);
    assert.ok(Math.abs((x0 ?? 0) - 100 / 600) < 1e-9 && Math.abs((x1 ?? 0) - 150 / 600) < 1e-9);
    assert.ok((y0 ?? 1) < (800 - 700 - 9) / 800 && (y1 ?? 0) > (800 - 700 + 2) / 800, 'from above the capitals to below the descenders');
    assert.strictEqual(itemBox([0, 0, 0, 0, 1, 1], 10, (x, y) => [x, y], 600, 800), null);
});

test('the texts next to a picture', () => {
    const items = [item('Handtekening:', 0.1, 0.7), item('far away', 0.1, 0.1)];
    assert.deepStrictEqual(textsNear([0.25, 0.69, 0.5, 0.74], items), ['Handtekening:']);
});
