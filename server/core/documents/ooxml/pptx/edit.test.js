'use strict';
/**
 * core/documents/ooxml/pptx/edit.mts: PowerPoint text operations change only what they name.
 * Every edit is checked with assertPackageDiff (masters, layouts, media and charts stay
 * byte-identical; inside a touched part only the spliced spans differ) and the result is read
 * again with the repo's pptxExtractor and jszip: untouched slides read exactly as before.
 *
 * Run: cd server && node --test core/documents/ooxml/pptx/edit.test.js
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { openPackage } = require('../package.mts');
const { applyPptxEdit } = require('./edit.mts');
const { inspectPptx } = require('./inspect.mts');
const { extractPptxText } = require('../../pptxExtractor');
const F = require('../../../../testUtils/ooxmlFixtures');
const { assertPackageDiff, assertPackageConsistent, partText } = require('../../../../testUtils/ooxmlPackageDiff');

let base;
test.before(async () => { base = await F.richPptx(); });

async function edit(buffer, operations) {
    const pkg = await openPackage(buffer);
    const outcome = applyPptxEdit(pkg, { operations });
    return { ...outcome, out: outcome.changed ? await pkg.toBuffer() : null, changes: pkg.changes() };
}

const text = async (buffer) => (await extractPptxText(buffer)).text;
const slides = async (buffer, range) => inspectPptx(await openPackage(buffer), { view: 'slides', slides: range }).slides;

test('replace_text over slides, a table and notes; the master and the layouts stay byte-identical', async () => {
    const r = await edit(base, [{ op: 'replace_text', find: 'Acme', replace: 'Globex' }]);
    const touched = ['ppt/slides/slide1.xml', 'ppt/notesSlides/notesSlide1.xml', 'ppt/slides/slide2.xml', 'ppt/slides/slide3.xml'];
    assert.deepEqual(r.changes.touched.sort(), [...touched].sort());
    assertPackageDiff(base, r.out, { touched, spans: r.spans });
    await assertPackageConsistent(r.out, base);
    assert.equal(await text(r.out), (await text(base)).split('Acme').join('Globex'));
    assert.ok(partText(r.out, 'ppt/slideLayouts/slideLayout2.xml').includes('Acme Corp'), 'text on the layout is never changed');
    assert.ok(partText(r.out, 'ppt/slides/slide1.xml').includes('<a:hlinkClick r:id="'), 'the link of the changed run stays');
    assert.equal(r.result.applied[0].summary, 'Replaced 6 matches of "Acme".');
});

test('replace_text scope: slides or notes only', async () => {
    const onlyNotes = await edit(base, [{ op: 'replace_text', find: 'Acme', replace: 'Globex', scope: 'notes' }]);
    assert.deepEqual(onlyNotes.changes.touched, ['ppt/notesSlides/notesSlide1.xml']);
    const onlySlides = await edit(base, [{ op: 'replace_text', find: 'mention', replace: 'Name', scope: 'slides' }]);
    assert.equal(onlySlides.out, null);
    assert.equal(onlySlides.result.applied[0].summary, 'No match for "mention".');
});

test('set_shape_text: more paragraphs than before take the last paragraph style; an unchanged paragraph is left alone', async () => {
    const r = await edit(base, [{ op: 'set_shape_text', slide: 1, shape: '3', paragraphs: ['Revenue grew at Acme', 'Costs fell', 'Margin up\nagain'] }]);
    assertPackageDiff(base, r.out, { touched: ['ppt/slides/slide1.xml'], spans: r.spans });
    assert.deepEqual(r.result.changed, ['s1/3'], 'the shape whose text was set is what the preview outlines');
    const xml = partText(r.out, 'ppt/slides/slide1.xml');
    const original = partText(base, 'ppt/slides/slide1.xml');
    const firstParagraph = original.slice(original.indexOf('<a:p>', original.indexOf('Revenue') - 400), original.indexOf('</a:p>', original.indexOf('Revenue')) + 6);
    assert.ok(xml.includes(firstParagraph), 'the first paragraph is byte-identical');
    assert.deepEqual((await slides(r.out, '1'))[0].shapes[1].paragraphs, ['Revenue grew at Acme', 'Costs fell', 'Margin up\nagain']);
    const fewer = await edit(base, [{ op: 'set_shape_text', slide: 1, shape: 3, paragraphs: ['Only one'] }]);
    assert.deepEqual((await slides(fewer.out, '1'))[0].shapes[1].paragraphs, ['Only one']);
    assert.equal(await text(fewer.out), (await text(base)).split('Revenue grew at Acme\nVisit the Acme site').join('Only one'));
});

test('set_shape_text names a shape by id or a unique name, and refuses tables, charts and pictures plainly', async () => {
    const cases = [
        [{ slide: 1, shape: 'Text 1' }, 'Slide 1 has 2 shapes named "Text 1"; name one by its id: 2, 3.'],
        [{ slide: 1, shape: 'Logo' }, 'Slide 1 has no shape "Logo". Its shapes: "Text 1" (id 2), "Text 1" (id 3).'],
        [{ slide: 3, shape: 'Table 0' }, 'Shape "Table 0" on slide 3 is a table; table data cannot be changed here yet. Use replace_text to change words in it.'],
        [{ slide: 2, shape: 'Chart 0' }, 'Shape "Chart 0" on slide 2 is a chart; chart data cannot be changed here.'],
        [{ slide: 2, shape: 'image 0' }, 'Shape "Image 0" on slide 2 is a picture; use replace_picture to change it.'],
        [{ slide: 7, shape: '2' }, 'There is no slide 7; this presentation has 3 slides.'],
    ];
    for (const [where, message] of cases) {
        const r = await edit(base, [{ op: 'set_shape_text', ...where, paragraphs: ['x'] }]);
        assert.deepEqual(r.result, { ok: false, errors: [{ i: 1, message }] });
    }
});

test('a much longer text in a box that shrinks text to fit gets a warning', async () => {
    const r = await edit(base, [{ op: 'set_shape_text', slide: 2, shape: 'Text 0', paragraphs: ['Small box with Acme and a great deal more text than before'] }]);
    assert.deepEqual(r.result.warnings, ['Slide 2, "Text 0": the text is 205% longer. PowerPoint shrinks text to fit this box, so it may come out smaller; check the slide.']);
    const replaced = await edit(base, [{ op: 'replace_text', find: 'review', replace: 'review of the whole financial year' }]);
    assert.deepEqual(replaced.result.warnings, ['Slide 1, "Text 1": the text is 133% longer; check that it still fits on the slide.']);
});

test('set_notes changes an existing notes page in place', async () => {
    const r = await edit(base, [{ op: 'set_notes', slide: 1, text: 'Thank the team\nThen questions' }]);
    assertPackageDiff(base, r.out, { touched: ['ppt/notesSlides/notesSlide1.xml'], spans: r.spans });
    assert.equal((await slides(r.out, '1'))[0].notes, 'Thank the team\nThen questions');
});

test('set_notes on a slide without notes adds a notes page on the notes master, linked both ways', async () => {
    const before = await F.withoutNotes(base, 2);
    assert.equal((await slides(before, '2'))[0].notes, null);
    const r = await edit(before, [{ op: 'set_notes', slide: 2, text: 'New notes & more' }]);
    const added = ['ppt/notesSlides/notesSlide2.xml', 'ppt/notesSlides/_rels/notesSlide2.xml.rels'];
    assertPackageDiff(before, r.out, { touched: ['[Content_Types].xml', 'ppt/slides/_rels/slide2.xml.rels'], added });
    await assertPackageConsistent(r.out, before);
    assert.equal((await slides(r.out, '2'))[0].notes, 'New notes & more');
    assert.ok((await text(r.out)).includes('Speaker notes:\nNew notes & more'));
    const rels = partText(r.out, 'ppt/notesSlides/_rels/notesSlide2.xml.rels');
    assert.ok(rels.includes('Target="../notesMasters/notesMaster1.xml"') && rels.includes('Target="../slides/slide2.xml"'), rels);
    assert.ok(partText(r.out, '[Content_Types].xml').includes('<Override PartName="/ppt/notesSlides/notesSlide2.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.notesSlide+xml"/>'));
});

test('set_notes without a notes master is refused plainly', async () => {
    const before = await F.withoutNotesMaster(await F.withoutNotes(base, 2));
    const r = await edit(before, [{ op: 'set_notes', slide: 2, text: 'x' }]);
    assert.equal(r.result.errors[0].message, 'This presentation has no notes master, so notes cannot be added to slide 2 here. Adding a note to any slide in PowerPoint once creates it.');
});

test('a reordered slide list: slide numbers follow the list, not the part names', async () => {
    const before = await F.withSlideOrder(base, [3, 1, 2]);
    const r = await edit(before, [{ op: 'set_shape_text', slide: 2, shape: '2', paragraphs: ['Retitled'] }]);
    assert.deepEqual(r.changes.touched, ['ppt/slides/slide1.xml']);
    assert.equal((await slides(r.out, '2'))[0].shapes[0].paragraphs[0], 'Retitled');
});

test('unsupported chart and master edits are refused plainly; a near name points to the operation', async () => {
    const r = await edit(base, [{ op: 'replace_text', find: 'Acme', replace: 'x' }, { op: 'set_chart_data', slide: 2 }, { op: 'set_font' }, { op: 'edit_master' }, { op: 'paint' }]);
    assert.deepEqual(r.result.errors.slice(0, 1), [
        { i: 2, message: 'Operation 2: set_chart_data is not possible here. Use add_table to insert a native table. Existing chart and table data cannot be changed.' },
    ]);
    assert.ok(r.result.errors[1].message.startsWith('Operation 3: "set_font" is not an operation for PowerPoint files; use format_text: format_text {'), r.result.errors[1].message);
    assert.ok(r.result.errors[1].message.includes('Example: {"op":"format_text"'));
    assert.ok(r.result.errors[2].message.includes('slide masters and layouts are not changed in this round'), r.result.errors[2].message);
    assert.ok(r.result.errors[3].message.includes('The operations: replace_text, set_shape_text, set_notes, format_text,'), r.result.errors[3].message);
    assert.equal(r.out, null);
    const conflict = await edit(base, [{ op: 'replace_text', find: 'grew', replace: 'rose' }, { op: 'set_shape_text', slide: 1, shape: '3', paragraphs: ['x'] }]);
    assert.equal(conflict.result.errors[0].message, 'Operations 1 and 2 both change slide 1, shape "Text 1". Make that change in one operation, or in two separate edits.');
});

test('move and delete slides by original number, then insert and inspect a native table', async () => {
    const original = await slides(base, '1-3');
    const moved = await edit(base, [{ op: 'move_slide', slide: 3, after: 1 }, { op: 'delete_slide', slide: 2 }]);
    assert.equal(moved.result.ok, true, JSON.stringify(moved.result));
    assert.deepEqual((await slides(moved.out, '1-2')).map((s) => s.shapes[0].paragraphs), [original[0].shapes[0].paragraphs, original[2].shapes[0].paragraphs]);
    const table = await edit(moved.out, [{ op: 'add_table', slide: 2, box: { x: 10, y: 30, w: 60, h: 25 }, rows: [['Fase', 'Status'], ['Ontwerp & test', 'Gereed']] }]);
    assert.equal(table.result.ok, true, JSON.stringify(table.result));
    const pkg = await openPackage(table.out);
    const model = require('./model.mts').openPptx(pkg);
    const native = model.slides[1].shapes.filter((shape) => shape.kind === 'table').at(-1);
    assert.equal(native.cells[1][0][0].text, 'Ontwerp & test');
    await assertPackageConsistent(table.out, base);
});

test('through the worker job table: pptx.inspect and pptx.edit', async () => {
    const { runOoxmlJobInProcess } = require('../worker.mts');
    const inspected = await runOoxmlJobInProcess({ handler: 'pptx.inspect', buffer: base, args: { view: 'overview' } });
    assert.equal(inspected.result.slideCount, 3);
    const edited = await runOoxmlJobInProcess({ handler: 'pptx.edit', buffer: base, args: { operations: [{ op: 'set_notes', slide: 3, text: 'Updated' }] } });
    assert.deepEqual(edited.changes, { touched: ['ppt/notesSlides/notesSlide3.xml'], added: [], removed: [] });
});
