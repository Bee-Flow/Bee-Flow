'use strict';
/**
 * core/documents/ooxml/docx/editPlan.mts on a real presentation: element patches written once and
 * in schema order, parts and relationships planned with their ids known while planning, overlap
 * between a patch and another change refused. Every edit is checked with assertPackageDiff (which
 * also checks the schema order of every touched part).
 *
 * Run: cd server && node --test core/documents/ooxml/docx/editPlan.test.js
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { EditPlan } = require('./editPlan.mts');
const { openPackage } = require('../package.mts');
const { descendants, firstChild, replaceSpan } = require('../xmlSpans.mts');
const { pptxgenjsPptx } = require('../../../../testUtils/ooxmlFixtures');
const { assertPackageDiff, assertPackageConsistent, partText } = require('../../../../testUtils/ooxmlPackageDiff');

const SLIDE = 'ppt/slides/slide1.xml';
const IMAGE_REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships/image';
const PNG = Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex');

async function opened() {
    const before = await pptxgenjsPptx();
    const pkg = await openPackage(before);
    const doc = pkg.readXml(SLIDE);
    return { before, pkg, doc };
}

test('three operations on one shape\'s p:spPr merge into one splice, in schema order', async () => {
    const { before, pkg, doc } = await opened();
    const spPr = [...descendants(doc.root, 'spPr')][0];
    const plan = new EditPlan();
    plan.patch({ part: SLIDE, source: doc.source }, spPr).child('a:xfrm', 1)?.child('a:off', 1)?.setAttribute('x', '0', 1);
    plan.patch({ part: SLIDE, source: doc.source }, spPr).child('a:solidFill', 2, { fresh: true })?.child('a:schemeClr', 2)?.setAttribute('val', 'accent1', 2);
    const ln = plan.patch({ part: SLIDE, source: doc.source }, spPr).child('a:ln', 3);
    ln?.setAttribute('w', '19050', 3);
    ln?.child('a:solidFill', 3)?.child('a:srgbClr', 3)?.setAttribute('val', '112233', 3);
    assert.equal(plan.prepare(), true);
    assert.deepEqual(plan.result(), { ok: true, applied: [], warnings: [], notChanged: [] });
    const spans = plan.finish(pkg);
    assert.deepEqual(spans[SLIDE], [{ start: spPr.span.start, end: spPr.span.end }]);
    const after = await pkg.toBuffer();
    assertPackageDiff(before, after, { touched: [SLIDE], spans });
    const text = partText(after, SLIDE);
    assert.ok(text.includes('<p:spPr><a:xfrm><a:off x="0" y="457200"/><a:ext cx="7315200" cy="914400"/></a:xfrm><a:prstGeom prst="rect"><a:avLst></a:avLst></a:prstGeom>'
        + '<a:solidFill><a:schemeClr val="accent1"/></a:solidFill><a:ln w="19050"><a:solidFill><a:srgbClr val="112233"/></a:solidFill></a:ln></p:spPr>'), text);
});

test('a contradiction between two operations fails the edit with both numbers', async () => {
    const { doc } = await opened();
    const spPr = [...descendants(doc.root, 'spPr')][0];
    const plan = new EditPlan();
    plan.patch({ part: SLIDE, source: doc.source }, spPr, { label: 'shape "Text 0" on slide 1' }).child('a:ln', 1)?.setAttribute('w', '12700', 1);
    plan.patch({ part: SLIDE, source: doc.source }, spPr).child('a:ln', 4)?.setAttribute('w', '25400', 4);
    const result = plan.result();
    assert.equal(result.ok, false);
    assert.deepEqual(result.errors.map((e) => e.i), [4]);
    assert.match(result.errors[0].message, /^Operations 1 and 4 both change "w" of <a:ln> of shape "Text 0" on slide 1, to different values\./);
});

test('a relationship id planned for a new picture is written inside a splice of the same edit', async () => {
    const { before, pkg, doc } = await opened();
    const plan = new EditPlan();
    const media = plan.freePartName(pkg, 'ppt/media/image', '.png');
    assert.equal(media, 'ppt/media/image1.png');
    const { relationshipId } = plan.addPart(pkg, media, PNG, { contentType: 'image/png', relationship: { source: SLIDE, type: IMAGE_REL } });
    assert.equal(relationshipId, 'rId4', 'the slide has rId1 to rId3');
    assert.equal(plan.freePartName(pkg, 'ppt/media/image', '.png'), 'ppt/media/image2.png', 'a planned name is taken');
    assert.throws(() => plan.addPart(pkg, media, PNG, { contentType: 'image/png' }), { code: 'part_exists' });
    const cSld = firstChild(doc.root, 'cSld');
    const fill = plan.ensure({ part: SLIDE, source: doc.source }, cSld, 'p:bg', 1)?.child('p:bgPr', 1)?.child('a:blipFill', 1);
    fill?.child('a:blip', 1)?.setAttribute('r:embed', relationshipId, 1);
    fill?.child('a:stretch', 1)?.child('a:fillRect', 1);
    plan.ensure({ part: SLIDE, source: doc.source }, cSld, 'p:bg', 1)?.child('p:bgPr', 1)?.child('a:effectLst', 1);
    const spans = plan.finish(pkg);
    const after = await pkg.toBuffer();
    const touched = ['[Content_Types].xml', SLIDE, 'ppt/slides/_rels/slide1.xml.rels'].filter((p) => pkg.changes().touched.includes(p));
    assertPackageDiff(before, after, { touched, added: [media], spans });
    await assertPackageConsistent(after, before);
    const reopened = await openPackage(after);
    const rel = reopened.relationships(SLIDE).find((r) => r.id === relationshipId);
    assert.equal(rel?.partName, media);
    assert.ok(partText(after, SLIDE).includes(`<p:cSld name="Slide 1"><p:bg><p:bgPr><a:blipFill><a:blip r:embed="${relationshipId}"/><a:stretch><a:fillRect/></a:stretch></a:blipFill><a:effectLst/></p:bgPr></p:bg><p:spTree>`));
});

test('planned relationships come before other actions, so an id given while planning stays free', async () => {
    const { pkg } = await opened();
    const plan = new EditPlan();
    plan.actions.push((p) => { p.addRelationship(SLIDE, { type: IMAGE_REL, target: 'ppt/media/image-1-1.png' }); });
    const first = plan.addRelationship(pkg, SLIDE, { type: IMAGE_REL, target: 'ppt/media/image-1-1.png' });
    const second = plan.relationshipId(pkg, SLIDE);
    assert.deepEqual([first, second], ['rId4', 'rId5']);
    plan.finish(pkg);
    assert.deepEqual(pkg.relationships(SLIDE).map((r) => r.id), ['rId1', 'rId2', 'rId3', 'rId4', 'rId5']);
});

test('a patch inside text another operation rewrites is refused, not written', async () => {
    const { doc } = await opened();
    const rPr = [...descendants(doc.root, 'rPr')][0];
    const run = rPr.parent;
    const plan = new EditPlan();
    plan.add(SLIDE, [replaceSpan(run.span, '<a:r><a:t>new</a:t></a:r>')]);
    plan.patch({ part: SLIDE, source: doc.source }, rPr).setAttribute('b', '1', 2);
    assert.equal(plan.prepare(), false);
    assert.match(plan.errors[0].message, /^Two changes in ppt\/slides\/slide1\.xml overlap/);
    const fresh = new EditPlan();
    fresh.add(SLIDE, [replaceSpan(run.span, '<a:r><a:t>new</a:t></a:r>')]);
    fresh.patch({ part: SLIDE, source: doc.source }, rPr).setAttribute('b', '1', 2);
    const { pkg } = await opened();
    assert.throws(() => fresh.finish(pkg), { code: 'invalid_splice' });
});
