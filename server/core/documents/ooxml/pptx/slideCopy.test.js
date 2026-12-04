// @typecheck strict
/**
 * duplicate_slide / add_slide on an existing presentation (./slideCopy.mts): a new slide part with the
 * source's XML and relationship ids, a relationship and a p:sldId in presentation.xml at the asked
 * position, an Override for the part; the source slide, the layouts and the master stay as they were.
 * Before, both operations were refused, so "put a new slide after slide 2" could not be done at all.
 *
 * Run: node --test core/documents/ooxml/pptx/slideCopy.test.js
 */

'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { openPackage } = require('../package.mts');
const { applyPptxEdit } = require('./edit.mts');
const { openPptx } = require('./model.mts');
const F = require('../../../../testUtils/ooxmlFixtures');
const { assertPackageConsistent, partText } = require('../../../../testUtils/ooxmlPackageDiff');

/** @type {Buffer} */
let base;
test.before(async () => { base = await F.richPptx(); });

/** @param {Buffer} buffer @param {object[]} operations */
async function edit(buffer, operations) {
    const pkg = await openPackage(buffer);
    const outcome = applyPptxEdit(pkg, { operations });
    return { ...outcome, out: outcome.changed ? await pkg.toBuffer() : null, changes: pkg.changes() };
}

/** @param {Buffer} buffer */
async function deck(buffer) {
    const model = openPptx(await openPackage(buffer));
    return model.slides.map((s) => ({ part: s.part, layout: s.layoutPart, notes: Boolean(s.notes), texts: s.shapes.map((sh) => sh.paragraphs.map((p) => p.text).join('|')).filter(Boolean) }));
}

test('add_slide after slide 1: a copy of slide 1 with the new title and points, in second place', async () => {
    const r = await edit(base, [{ op: 'add_slide', slide: 1, after: 1, title: 'Nadelen van thuiswerken', body: ['Minder contact', 'Thuis afgeleid', 'Lastiger inwerken'] }]);
    assert.equal(r.result.ok, true, JSON.stringify(r.result));
    assert.ok(r.out);
    await assertPackageConsistent(r.out, base);
    const before = await deck(base);
    const after = await deck(r.out);
    assert.equal(after.length, before.length + 1);
    assert.deepEqual(after[0], before[0], 'the source slide is unchanged');
    assert.deepEqual(after.slice(2), before.slice(1), 'the slides after it keep their order');
    const added = after[1];
    assert.equal(added.layout, before[0].layout, 'the copy takes the source slide\'s layout');
    assert.equal(added.notes, false, 'speaker notes are not copied');
    assert.deepEqual(added.texts, ['Nadelen van thuiswerken', 'Minder contact|Thuis afgeleid|Lastiger inwerken']);
    assert.deepEqual(r.changes.added.filter((p) => p.startsWith('ppt/slides/')).sort(), [added.part, `ppt/slides/_rels/${added.part.split('/').pop()}.rels`].sort());
    assert.ok(partText(r.out, '[Content_Types].xml').includes(`PartName="/${added.part}"`), 'the new part has its Override');
    const rels = partText(r.out, `ppt/slides/_rels/${added.part.split('/').pop()}.rels`);
    assert.ok(!rels.includes('notesSlide'), 'no relationship to the source\'s notes');
    const source = partText(base, before[0].part);
    for (const id of source.match(/r:id="rId\d+"/g) ?? []) assert.ok(partText(r.out, added.part).includes(id) && rels.includes(`Id="${id.slice(6, -1)}"`), `${id} still resolves on the copy`);
    const ids = [...partText(r.out, 'ppt/presentation.xml').matchAll(/<p:sldId id="(\d+)"/g)].map((m) => Number(m[1]));
    assert.equal(new Set(ids).size, ids.length, 'slide ids are unique');
    assert.ok(r.result.applied[0].summary.startsWith('Added a copy of slide 1 after slide 1'));
});

test('duplicate_slide at the start and two copies in one edit get their own parts and ids', async () => {
    const r = await edit(base, [{ op: 'duplicate_slide', slide: 3, after: 0 }, { op: 'duplicate_slide', slide: 1 }]);
    assert.equal(r.result.ok, true, JSON.stringify(r.result));
    assert.ok(r.out);
    await assertPackageConsistent(r.out, base);
    const before = await deck(base);
    const after = await deck(r.out);
    assert.equal(after.length, 5);
    assert.deepEqual(after[0].texts, before[2].texts);
    assert.deepEqual(after[2].texts, before[0].texts);
    assert.notEqual(after[0].part, after[2].part);
});

test('a slide with a chart is refused with a reason; nothing is stored', async () => {
    const r = await edit(base, [{ op: 'duplicate_slide', slide: 2 }]);
    assert.equal(r.result.ok, false);
    assert.equal(r.changed, false);
    assert.match(JSON.stringify(r.result), /holds a chart/);
});

test('add_slide without text, and a copy of a slide another operation changes, are refused', async () => {
    const empty = await edit(base, [{ op: 'add_slide', slide: 1 }]);
    assert.equal(empty.result.ok, false);
    assert.match(JSON.stringify(empty.result), /needs the new slide's text/);
    const both = await edit(base, [{ op: 'duplicate_slide', slide: 1 }, { op: 'replace_text', find: 'quarterly', replace: 'yearly' }]);
    assert.equal(both.result.ok, false);
    assert.match(JSON.stringify(both.result), /copies slide 1 and another operation of this edit changes that slide/);
});
