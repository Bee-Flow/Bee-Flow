'use strict';
/**
 * testUtils/ooxmlOrderCheck.js and its use in assertPackageDiff: a part an edit writes with two
 * children swapped fails, a part that was already out of order before the edit does not.
 *
 * Run: cd server && node --test testUtils/ooxmlOrderCheck.test.js
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { orderIssuesIn, newOrderIssues, assertSchemaOrder } = require('./ooxmlOrderCheck');
const { assertPackageDiff } = require('./ooxmlPackageDiff');
const { pptxgenjsPptx } = require('./ooxmlFixtures');
const { openPackage } = require('../core/documents/ooxml/package.mts');

const SLIDE = 'ppt/slides/slide1.xml';
const IN_ORDER = '<a:noFill/><a:ln></a:ln>';
const SWAPPED = '<a:ln></a:ln><a:noFill/>';

test('a deliberately swapped pair is caught, with its path', async () => {
    const pkg = await openPackage(await pptxgenjsPptx());
    const text = pkg.readText(SLIDE);
    assert.ok(text.includes(IN_ORDER));
    assert.deepEqual(orderIssuesIn(text, SLIDE), []);
    assert.deepEqual(orderIssuesIn(text.replace(IN_ORDER, SWAPPED), SLIDE), ['p:sld/p:cSld/p:spTree/p:sp/p:spPr: <a:noFill> after <a:ln>']);
    assert.throws(() => assertSchemaOrder(text.replace(IN_ORDER, SWAPPED), SLIDE), /children out of schema order/);
});

test('issues the part had before are not new; one more of the same kind is', () => {
    const W = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"';
    const run = '<w:r><w:rPr><w:sz w:val="1"/><w:b/></w:rPr></w:r>';
    const before = `<w:p ${W}>${run}</w:p>`;
    assert.deepEqual(orderIssuesIn(before), ['w:p/w:r/w:rPr: <w:b> after <w:sz>']);
    assert.deepEqual(newOrderIssues(before, before.replace('<w:rPr>', '<w:rPr><w:i/>')), []);
    assert.deepEqual(newOrderIssues(before, `<w:p ${W}>${run}${run}</w:p>`), ['w:p/w:r/w:rPr: <w:b> after <w:sz>']);
    assert.deepEqual(newOrderIssues(null, `<w:rPr ${W}><w:b/><w:rStyle w:val="x"/></w:rPr>`), ['w:rPr: <w:rStyle> after <w:b>']);
});

test('assertPackageDiff checks the order of a touched part unless told not to, and ignores old issues', async () => {
    const before = await pptxgenjsPptx();
    const pkg = await openPackage(before);
    pkg.replaceText(SLIDE, pkg.readText(SLIDE).replace(IN_ORDER, SWAPPED));
    const swapped = await pkg.toBuffer();
    assert.throws(() => assertPackageDiff(before, swapped, { touched: [SLIDE] }), /ppt\/slides\/slide1\.xml: children out of schema order/);
    assertPackageDiff(before, swapped, { touched: [SLIDE], order: false });

    const again = await openPackage(swapped);
    again.replaceText(SLIDE, again.readText(SLIDE).replace('Quarterly review', 'Yearly review'));
    assertPackageDiff(swapped, await again.toBuffer(), { touched: [SLIDE] });
});
