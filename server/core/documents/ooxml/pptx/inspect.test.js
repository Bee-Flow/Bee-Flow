'use strict';
/**
 * core/documents/ooxml/pptx/inspect.mts: slides in the order the presentation shows them, with
 * layout, hidden flag, shapes (id, name, kind, placeholder, autofit, text), tables and notes,
 * paged by the inspect caps, without changing anything; the layout view as compact text.
 *
 * Run: cd server && node --test core/documents/ooxml/pptx/inspect.test.js
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { openPackage } = require('../package.mts');
const { inspectPptx } = require('./inspect.mts');
const F = require('../../../../testUtils/ooxmlFixtures');
const P = require('../../../../testUtils/ooxmlPptxFixtures');

let base;
test.before(async () => { base = await F.richPptx(); });

test('slides view: shapes with placeholders, autofit, text per paragraph, tables, notes and the hidden flag', async () => {
    const pkg = await openPackage(base);
    const o = inspectPptx(pkg, { view: 'slides' });
    assert.equal(o.slideCount, 3);
    assert.equal(o.hasNotesMaster, true);
    assert.deepEqual(o.slides[0], {
        number: 1, hidden: false, layout: 'BRANDED', notes: 'Mention Acme growth',
        shapes: [
            { id: '2', name: 'Text 1', kind: 'text', placeholder: { type: 'title', idx: '101' }, paragraphs: ['Acme quarterly review'] },
            { id: '3', name: 'Text 1', kind: 'text', placeholder: { type: 'body', idx: '102' }, paragraphs: ['Revenue grew at Acme', 'Visit the Acme site'] },
        ],
    });
    assert.deepEqual(o.slides[1].shapes.map((s) => [s.kind, s.autofit ?? null]), [['text', 'shrink'], ['picture', null], ['chart', null]]);
    assert.deepEqual(o.slides[2].shapes[0].table, { rows: 2, columns: 2, cells: [['Region', 'Owner'], ['North', 'Acme']] });
    assert.equal(o.slides[2].hidden, true);
    assert.deepEqual(pkg.changes(), { touched: [], added: [], removed: [] });
});

test('slides come in slide-list order, not part-number order; a title in a plain text box is found by its role', async () => {
    const o = inspectPptx(await openPackage(await F.withSlideOrder(base, [3, 1, 2])), {});
    assert.deepEqual(o.slides.map((s) => [s.number, s.title, s.hidden, s.tables]), [[1, '', true, 1], [2, 'Acme quarterly review', false, 0], [3, 'Small box with Acme', false, 0]]);
    assert.deepEqual(o.slides[2], { number: 3, hidden: false, layout: 'DEFAULT', title: 'Small box with Acme', hasNotes: false, shapes: 3, pictures: 1, charts: 1, tables: 0 });
});

test('a slide range and the page caps select and page the slides', async (t) => {
    t.after(() => { delete process.env.OFFICE_INSPECT_MAX_ROWS; });
    const pkg = await openPackage(base);
    assert.deepEqual(inspectPptx(pkg, { view: 'slides', slides: '2-3' }).slides.map((s) => s.number), [2, 3]);
    assert.deepEqual(inspectPptx(pkg, { view: 'slides', slides: '3,1' }).slides.map((s) => s.number), [1, 3]);
    process.env.OFFICE_INSPECT_MAX_ROWS = '2';
    const first = inspectPptx(pkg, {});
    assert.deepEqual([first.slides.length, first.nextCursor], [2, '2']);
    assert.deepEqual(inspectPptx(pkg, { cursor: '2' }).slides.map((s) => s.number), [3]);
});

test('a file that is not a presentation is refused with a sentence', async () => {
    await assert.rejects(async () => inspectPptx(await openPackage(await F.docxLibraryDocx())), { code: 'unsupported_format', message: 'This file is not a PowerPoint presentation.' });
});

test('layout view: compact text without the package hash; overview by default, shape lines with slides', async () => {
    const pkg = await openPackage(await P.layoutDeck());
    const overview = inspectPptx(pkg, { view: 'layout' });
    assert.deepEqual(Object.keys(overview), ['view', 'text', 'nextCursor']);
    assert.match(overview.text, /^deck 4 slides \(1 hidden\)/);
    assert.doesNotMatch(overview.text, /s1\/2 /);
    const detail = inspectPptx(pkg, { view: 'layout', slides: '2' });
    assert.match(detail.text, /^s2\/2 title "1971: De microprocessor" box 3\.8,6\.7,75,13\.3 f1$/m);
    assert.equal(detail.nextCursor, null);
});
