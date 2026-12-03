'use strict';
/**
 * Two DIFFERENT operations of one edit that change the same property apply in the order given: the
 * later one counts and the result says so once (core/documents/ooxml/elementPatch.mts inOrder). The
 * same operation twice with different values stays a refusal.
 *
 * Run: cd server && node --test core/documents/ooxml/docx/opOrder.test.js
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { EditPlan } = require('./editPlan.mts');
const { openPackage } = require('../package.mts');
const { descendants } = require('../xmlSpans.mts');
const { applyDocxEdit } = require('./edit.mts');
const { applyPptxEdit } = require('../pptx/edit.mts');
const D = require('../../../../testUtils/ooxmlDocxFixtures');
const { pptxgenjsPptx } = require('../../../../testUtils/ooxmlFixtures');
const { layoutDeck } = require('../../../../testUtils/ooxmlPptxFixtures');
const { assertPackageDiff, partText } = require('../../../../testUtils/ooxmlPackageDiff');

const SLIDE = 'ppt/slides/slide1.xml';

test('different operations on one attribute: the later counts and is noted; the same operation twice is refused', async () => {
    const pkg = await openPackage(await pptxgenjsPptx());
    const doc = pkg.readXml(SLIDE);
    const spPr = [...descendants(doc.root, 'spPr')][0];
    const plan = new EditPlan();
    plan.opNames.set(1, 'set_fill_line').set(2, 'format_text').set(3, 'format_text');
    plan.patch({ part: SLIDE, source: doc.source }, spPr).child('a:ln', 1)?.setAttribute('w', '12700', 1);
    plan.patch({ part: SLIDE, source: doc.source }, spPr).child('a:ln', 2)?.setAttribute('w', '25400', 2);
    let result = plan.result();
    assert.equal(result.ok, true, JSON.stringify(result));
    assert.deepEqual(result.warnings, ['format_text after set_fill_line (operations 1 and 2) on <a:ln> "w": applied in order, the later counts, now 25400.']);
    plan.patch({ part: SLIDE, source: doc.source }, spPr).child('a:ln', 3)?.setAttribute('w', '9525', 3);
    result = plan.result();
    assert.equal(result.ok, false);
    assert.match(result.errors[0].message, /^Operations 2 and 3 both change "w" of <a:ln>/);
});

test('Word: clear_direct_formatting and then format_runs with a colour in one edit: the colour is written, the note says so', async () => {
    const before = await D.messyDocx();
    const pkg = await openPackage(before);
    const ops = [
        { op: 'clear_direct_formatting', match: { all: true } },
        { op: 'format_runs', match: { all: true }, color: '#C00000' },
    ];
    const outcome = applyDocxEdit(pkg, { operations: ops });
    assert.equal(outcome.result.ok, true, JSON.stringify(outcome.result));
    assert.ok(outcome.result.warnings.some((w) => w.startsWith('format_runs after clear_direct_formatting (operations 1 and 2) on <w:color>')), JSON.stringify(outcome.result.warnings));
    const after = await pkg.toBuffer();
    assertPackageDiff(before, after, { touched: pkg.changes().touched, spans: outcome.spans });
    assert.ok(partText(after, 'word/document.xml').includes('<w:color w:val="C00000"/>'));
});

test('PowerPoint: two format_text with different colours on one shape stay a refusal', async () => {
    const pkg = await openPackage(await layoutDeck());
    const outcome = applyPptxEdit(pkg, { operations: [
        { op: 'format_text', refs: ['s2/2'], color: '#FF0000' },
        { op: 'format_text', refs: ['s2/2'], color: '#00FF00' },
    ] });
    assert.equal(outcome.result.ok, false);
    assert.match(outcome.result.errors[0].message, /^Operations 1 and 2 both change/);
});
