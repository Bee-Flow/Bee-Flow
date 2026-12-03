// @typecheck
/**
 * The PPTX reader reads a deck as PowerPoint shows it:
 *   - slides in the order of presentation.xml's slide list, not by part number
 *     (a deck whose slides were moved around has slide2.xml first);
 *   - a line break written with run properties (`<a:br><a:rPr …/></a:br>`, as
 *     PowerPoint and LibreOffice write it) still breaks the line.
 *
 * Run: cd server && node --test core/documents/pptxExtractor.order.test.js
 */
'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const F = require('../../testUtils/ooxmlFixtures');
const { extractPptxText } = require('./pptxExtractor');

test('slides come in the order of the slide list, not of their part numbers', async () => {
    const deck = await F.withSlideOrder(await F.richPptx(), [3, 1, 2]);
    const { text } = await extractPptxText(deck);
    const first = text.indexOf('## Slide 1');
    assert.ok(first >= 0);
    assert.match(text.slice(first), /^## Slide 1\n\| Region \| Owner \|/, 'the third part (the table) is the first slide');
    assert.match(text, /## Slide 2: Acme quarterly review/);
    assert.match(text, /## Slide 3: Small box with Acme/);
});

test('a line break that carries run properties keeps the lines apart', async () => {
    const deck = await F.editPart(await F.richPptx(), 'ppt/slides/slide2.xml', (/** @type {string} */ xml) => {
        const at = xml.indexOf('Small box with Acme');
        const mid = at + 'Small box'.length;
        return `${xml.slice(0, mid)}</a:t></a:r><a:br><a:rPr lang="en-US" dirty="0"/></a:br><a:r><a:rPr lang="en-US"/><a:t>${xml.slice(mid + 1)}`;
    });
    const { text } = await extractPptxText(deck);
    assert.match(text, /Small box\nwith Acme/);
});
