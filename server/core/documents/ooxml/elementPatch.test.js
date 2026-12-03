'use strict';
/**
 * core/documents/ooxml/elementPatch.mts: changes collected per element and written once, in
 * schema order; agreeing changes merge, contradicting ones are refused; a missing element is
 * created at its schema place without rewriting its parent.
 *
 * Run: cd server && node --test core/documents/ooxml/elementPatch.test.js
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { PatchSet } = require('./elementPatch.mts');
const { orderIssues } = require('./xmlOrder.mts');
const { applySplices, parseXml, descendants, firstChild } = require('./xmlSpans.mts');
const { assertOutsideSpansUnchanged } = require('../../../testUtils/ooxmlPackageDiff');

const NS = 'xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"';
const SLIDE = `<p:sld ${NS}><p:cSld name="One"><p:spTree><p:sp><p:nvSpPr><p:cNvPr id="2" name="Box"/><p:cNvSpPr/><p:nvPr/></p:nvSpPr>`
    + `<p:spPr><a:prstGeom prst="rect"><a:avLst/></a:prstGeom><a:noFill/><a:extLst><a:ext uri="{X}"/></a:extLst></p:spPr>`
    + `<p:txBody><a:bodyPr/><a:p><a:r><a:rPr lang='en-US' sz="1200"/><a:t>Hi</a:t></a:r></a:p></p:txBody></p:sp></p:spTree></p:cSld></p:sld>`;

/** @param {string} source @param {string} local */
function find(source, local) {
    const doc = parseXml(source);
    const el = [...descendants(doc.root, local)][0];
    assert.ok(el, `no <${local}>`);
    return { doc, el };
}

/** A PatchSet that records refusals; `apply` writes its splices for one part. */
function patchSet() {
    /** @type {Array<{ message: string, i: number }>} */
    const refused = [];
    const set = new PatchSet((message, i) => refused.push({ message, i }));
    const apply = (/** @type {string} */ source, part = 'slide.xml') => {
        const splices = set.splices().get(part) ?? [];
        return { text: applySplices(source, splices), splices };
    };
    return { set, refused, apply };
}

test('three changes on one p:spPr are written as one splice, children in schema order', () => {
    const { set, refused, apply } = patchSet();
    const { el } = find(SLIDE, 'spPr');
    const spPr = set.patch({ part: 'slide.xml', source: SLIDE }, el);
    const xfrm = spPr.child('a:xfrm', 1);
    xfrm.child('a:off', 1).setAttribute('x', '914400', 1);
    xfrm.child('a:off', 1).setAttribute('y', '457200', 1);
    xfrm.child('a:ext', 1).setAttribute('cx', '1828800', 1);
    xfrm.child('a:ext', 1).setAttribute('cy', '914400', 1);
    spPr.child('a:solidFill', 2, { fresh: true }).child('a:srgbClr', 2).setAttribute('val', 'FF0000', 2);
    const ln = spPr.child('a:ln', 3);
    ln.setAttribute('w', '12700', 3);
    ln.child('a:prstDash', 3).setAttribute('val', 'dash', 3);
    const { text, splices } = apply(SLIDE);
    assert.deepEqual(refused, []);
    assert.equal(splices.length, 1);
    assert.deepEqual(splices.map((s) => [s.start, s.end]), [[el.span.start, el.span.end]]);
    assert.ok(text.includes('<p:spPr><a:xfrm><a:off x="914400" y="457200"/><a:ext cx="1828800" cy="914400"/></a:xfrm>'
        + '<a:prstGeom prst="rect"><a:avLst/></a:prstGeom><a:solidFill><a:srgbClr val="FF0000"/></a:solidFill>'
        + '<a:ln w="12700"><a:prstDash val="dash"/></a:ln><a:extLst><a:ext uri="{X}"/></a:extLst></p:spPr>'), text);
    assert.deepEqual(orderIssues(parseXml(text).root), []);
    assertOutsideSpansUnchanged(SLIDE, text, splices);
});

test('a missing element is created at its schema place, as one insertion that leaves the parent as it was', () => {
    const { set, apply } = patchSet();
    const { el: cSld } = find(SLIDE, 'cSld');
    const bg = set.ensure({ part: 'slide.xml', source: SLIDE }, cSld, 'p:bg', 1);
    bg.child('p:bgPr', 1).child('a:solidFill', 1).child('a:schemeClr', 1).setAttribute('val', 'accent1', 1);
    bg.child('p:bgPr', 1).child('a:effectLst', 1);
    const { text, splices } = apply(SLIDE);
    assert.equal(splices.length, 1);
    const spTree = firstChild(cSld, 'spTree');
    assert.deepEqual([splices[0].start, splices[0].end], [spTree.span.start, spTree.span.start]);
    assert.ok(text.includes('<p:cSld name="One"><p:bg><p:bgPr><a:solidFill><a:schemeClr val="accent1"/></a:solidFill><a:effectLst/></p:bgPr></p:bg><p:spTree>'), text);
    assert.deepEqual(orderIssues(parseXml(text).root), []);
});

test('setting one member of the fill choice removes the other; a self-closing element gets its children', () => {
    const { set, apply } = patchSet();
    const source = `<p:spPr ${NS}><a:noFill/></p:spPr>`;
    const root = parseXml(source).root;
    set.patch({ part: 'slide.xml', source }, root).child('a:gradFill', 1);
    assert.equal(apply(source).text, `<p:spPr ${NS}><a:gradFill/></p:spPr>`);

    const empty = `<p:spPr ${NS}/>`;
    const other = patchSet();
    other.set.patch({ part: 'slide.xml', source: empty }, parseXml(empty).root).child('a:ln', 1).setAttribute('w', '9525', 1);
    other.set.patch({ part: 'slide.xml', source: empty }, parseXml(empty).root);
    assert.equal(other.apply(empty).text, `<p:spPr ${NS}><a:ln w="9525"/></p:spPr>`);
});

test('agreeing changes from several operations merge; contradicting ones are refused with both operation numbers', () => {
    const { set, refused, apply } = patchSet();
    const { el } = find(SLIDE, 'rPr');
    assert.equal(set.patch({ part: 'slide.xml', source: SLIDE }, el).setAttribute('b', '1', 1), true);
    assert.equal(set.patch({ part: 'slide.xml', source: SLIDE }, el).setAttribute('b', '1', 2), true);
    assert.equal(set.patch({ part: 'slide.xml', source: SLIDE }, el).setAttribute('sz', '2400', 2), true);
    assert.deepEqual(refused, []);
    assert.ok(apply(SLIDE).text.includes(`<a:rPr lang='en-US' sz="2400" b="1"/>`), 'existing attributes keep their quotes');

    assert.equal(set.patch({ part: 'slide.xml', source: SLIDE }, el).setAttribute('sz', '1800', 3), false);
    assert.equal(refused.length, 1);
    assert.equal(refused[0].i, 3);
    assert.match(refused[0].message, /^Operations 2 and 3 both change "sz" of <a:rPr> in slide\.xml, to different values\./);
});

test('two operations that pick different members of one choice are refused', () => {
    const { set, refused } = patchSet();
    const { el } = find(SLIDE, 'spPr');
    assert.ok(set.patch({ part: 'slide.xml', source: SLIDE }, el, { label: 'shape "Box"' }).child('a:solidFill', 1));
    assert.equal(set.patch({ part: 'slide.xml', source: SLIDE }, el).child('a:gradFill', 2), null);
    assert.equal(set.patch({ part: 'slide.xml', source: SLIDE }, el).setChild('a:noFill', '<a:noFill/>', 4), false);
    assert.equal(refused.length, 2);
    assert.match(refused[0].message, /Operations 1 and 2 both change <a:noFill> or <a:solidFill> or .* of shape "Box"/);
    assert.match(refused[1].message, /^Operations 1 and 4/);
});

test('removing what another operation sets, and one operation giving two values, are refused', () => {
    const { set, refused } = patchSet();
    const { el } = find(SLIDE, 'spPr');
    const spPr = set.patch({ part: 'slide.xml', source: SLIDE }, el);
    spPr.child('a:ln', 1);
    assert.equal(spPr.removeChild('a:ln', 2), false);
    spPr.setAttribute('bwMode', 'auto', 5);
    assert.equal(spPr.setAttribute('bwMode', 'gray', 5), false);
    assert.match(refused[0].message, /Operations 1 and 2 both change <a:ln>/);
    assert.match(refused[1].message, /^Operation 5 sets "bwMode" of <p:spPr> in slide\.xml twice, to different values\.$/);
});

test('a patch inside a patched element is written by the outer one; elsewhere each element has its own splice', () => {
    const { set, apply } = patchSet();
    const { doc, el: spPr } = find(SLIDE, 'spPr');
    const rPr = [...descendants(doc.root, 'rPr')][0];
    const sp = spPr.parent;
    set.patch({ part: 'slide.xml', source: SLIDE }, rPr).setAttribute('i', '1', 1);
    set.patch({ part: 'slide.xml', source: SLIDE }, spPr).removeChild('a:extLst', 2);
    assert.equal(apply(SLIDE).splices.length, 2);
    set.patch({ part: 'slide.xml', source: SLIDE }, sp).setAttribute('useBgFill', '1', 3);
    const { text, splices } = apply(SLIDE);
    assert.equal(splices.length, 1);
    assert.ok(text.includes('<p:sp useBgFill="1">') && text.includes('i="1"') && !text.includes('extLst'), text);
});

test('names take the prefix the part binds; a namespace not bound is declared; an unknown child is a programming error', () => {
    const source = '<d:blipFill xmlns:d="http://schemas.openxmlformats.org/drawingml/2006/main"><d:stretch/></d:blipFill>';
    const { set, apply } = patchSet();
    set.patch({ part: 'slide.xml', source }, parseXml(source).root).child('a:blip', 1).setAttribute('r:embed', 'rId7', 1);
    assert.equal(apply(source).text, '<d:blipFill xmlns:d="http://schemas.openxmlformats.org/drawingml/2006/main">'
        + '<d:blip xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" r:embed="rId7"/><d:stretch/></d:blipFill>');
    assert.throws(() => set.patch({ part: 'slide.xml', source }, parseXml(source).root).child('a:xfrm', 1), /not a child the order table of <d:blipFill> knows/);
});

test('fresh writes an element from scratch, text content is escaped, unchanged patches write nothing', () => {
    const source = `<a:r ${NS}><a:rPr lang="en-US" b="1"><a:latin typeface="Arial"/></a:rPr><a:t>old</a:t></a:r>`;
    const root = parseXml(source).root;
    const { set, apply } = patchSet();
    const run = set.patch({ part: 'part.xml', source }, root);
    run.child('a:rPr', 1, { fresh: true }).setAttribute('sz', '1000', 1);
    run.child('a:t', 1).setText('a < b', 1);
    const { text, splices } = apply(source, 'part.xml');
    assert.equal(splices.length, 1);
    assert.equal(text, `<a:r ${NS}><a:rPr sz="1000"/><a:t>a &lt; b</a:t></a:r>`);

    const untouched = patchSet();
    untouched.set.patch({ part: 'part.xml', source }, root).child('a:rPr', 1);
    assert.equal(untouched.apply(source, 'part.xml').splices.length, 0);
});

test('an insert-mode parent and a patched child of it give separate splices that apply together', () => {
    const { set, apply } = patchSet();
    const { el: sp } = find(SLIDE, 'sp');
    set.ensure({ part: 'slide.xml', source: SLIDE }, sp, 'p:style', 1).child('a:lnRef', 1);
    set.ensure({ part: 'slide.xml', source: SLIDE }, sp, 'p:spPr', 2).setAttribute('bwMode', 'auto', 2);
    const { text, splices } = apply(SLIDE);
    assert.equal(splices.length, 2);
    assert.ok(text.includes('<p:spPr bwMode="auto">'), text);
    assert.ok(text.includes('</p:spPr><p:style><a:lnRef/></p:style><p:txBody>'), text);
    assert.deepEqual(orderIssues(parseXml(text).root), []);
});

test('a child written fresh keeps the value of an attribute the patch sets again, and drops the others', () => {
    const { set, refused, apply } = patchSet();
    const { el } = find(SLIDE, 'rPr');
    const rPr = set.patch({ part: 'slide.xml', source: SLIDE }, el);
    rPr.makeFresh(1);
    rPr.setAttribute('sz', '2400', 1);
    const { text } = apply(SLIDE);
    assert.deepEqual(refused, []);
    assert.ok(text.includes('<a:rPr sz="2400"/>'), text);
});
