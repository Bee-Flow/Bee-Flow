'use strict';
/**
 * Word and PowerPoint edits checked against a real office suite (LibreOffice or Collabora
 * Office, headless). OPT-IN: runs only with OOXML_OFFICE_SUITE_TEST=1 and a suite on this
 * machine (soffice or libreoffice on the PATH, or the Collabora Office or LibreOffice flatpak);
 * otherwise every test is skipped.
 *
 * A generated file is first saved by the suite, which gives a "real suite" file with what
 * generators do not write (rsid attributes, run splits, a table of contents in a content
 * control, end-of-paragraph properties, its own notes pages). That file is edited, the edit is
 * checked with assertPackageDiff, and the suite must load the result (a load error writes no
 * output) and read every untouched paragraph and slide exactly as it read the unedited file.
 *
 * Run: cd server && OOXML_OFFICE_SUITE_TEST=1 node --test core/documents/ooxml/docx/officeSuite.test.js
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { openPackage } = require('../package.mts');
const { applyDocxEdit } = require('./edit.mts');
const { inspectDocx } = require('./inspect.mts');
const { applyPptxEdit } = require('../pptx/edit.mts');
const { inspectPptx } = require('../pptx/inspect.mts');
const F = require('../../../../testUtils/ooxmlFixtures');
const { assertPackageDiff, assertPackageConsistent } = require('../../../../testUtils/ooxmlPackageDiff');

const FLATPAKS = [['com.collaboraoffice.Office', '/app/collaboraoffice/program/soffice'], ['org.libreoffice.LibreOffice', 'libreoffice']];

/** How to start the suite: [command, ...leading arguments] taking a work folder, or null. */
function findSuite() {
    for (const bin of ['soffice', 'libreoffice']) {
        if (spawnSync(bin, ['--version'], { timeout: 30_000 }).status === 0) return () => [bin];
    }
    for (const [id, command] of FLATPAKS) {
        if (spawnSync('flatpak', ['info', id], { timeout: 30_000 }).status === 0) return (dir) => ['flatpak', 'run', `--filesystem=${dir}`, `--command=${command}`, id];
    }
    return null;
}

const suite = process.env.OOXML_OFFICE_SUITE_TEST === '1' ? findSuite() : null;
const skip = suite ? false : 'set OOXML_OFFICE_SUITE_TEST=1 on a machine with LibreOffice or Collabora Office';
let work;

test.before(() => { if (suite) work = fs.mkdtempSync(path.join(os.tmpdir(), 'ooxml-suite-')); });
test.after(() => { if (work) fs.rmSync(work, { recursive: true, force: true }); });

/** The suite's conversion of `buffer` (saved as name) with `filter`; null when it could not load it. */
function convert(buffer, name, filter) {
    const inDir = fs.mkdtempSync(path.join(work, 'in-'));
    const outDir = path.join(inDir, 'out');
    fs.writeFileSync(path.join(inDir, name), buffer);
    const [command, ...lead] = suite(work);
    const args = [...lead, '--headless', '--norestore', `-env:UserInstallation=file://${work}/profile`, '--convert-to', filter, '--outdir', outDir, path.join(inDir, name)];
    const ext = filter.slice(0, filter.indexOf(':'));
    const target = path.join(outDir, `${name.slice(0, name.lastIndexOf('.'))}.${ext}`);
    for (let attempt = 0; attempt < 2 && !fs.existsSync(target); attempt += 1) spawnSync(command, args, { timeout: 180_000 });
    return fs.existsSync(target) ? fs.readFileSync(target) : null;
}

const docxText = (buffer) => {
    const out = convert(buffer, 'doc.docx', 'txt:Text (encoded):UTF8');
    assert.ok(out, 'the suite could not load the document');
    return out.toString('utf8').split('\r\n').join('\n');
};
const pptxRoundTrip = (buffer) => {
    const out = convert(buffer, 'deck.pptx', 'pptx:Impress MS PowerPoint 2007 XML');
    assert.ok(out, 'the suite could not load the presentation');
    return out;
};

test('Word: a suite-saved document edited in place loads in the suite and reads as expected', { skip, timeout: 600_000 }, async () => {
    const real = convert(await F.richDocx(), 'rich.docx', 'docx:MS Word 2007 XML');
    assert.ok(real, 'the suite could not save the generated document');
    const outline = inspectDocx(await openPackage(real), { view: 'outline' });
    const id = (text) => outline.blocks.find((b) => b.type === 'paragraph' && b.text === text && !b.field).id;
    const pkg = await openPackage(real);
    const outcome = applyDocxEdit(pkg, { operations: [
        { op: 'replace_text', find: 'Acme', replace: 'Globex' },
        { op: 'replace_text', find: 'grew strongly', replace: 'rose' },
        { op: 'set_paragraph_text', paragraphId: id('Closing paragraph'), text: 'Closing words' },
        { op: 'insert_paragraph_after', paragraphId: id('Figures'), text: 'Inserted line' },
        { op: 'delete_paragraph', paragraphId: id('Name\tValue') },
        { op: 'set_table_cell', table: 1, row: 3, column: 2, text: '21' },
        { op: 'add_table_row', table: 1, cells: ['Gamma', '30'] },
    ] });
    assert.equal(outcome.result.ok, true, JSON.stringify(outcome.result));
    const out = await pkg.toBuffer();
    assertPackageDiff(real, out, { touched: pkg.changes().touched, spans: outcome.spans });
    await assertPackageConsistent(out, real);
    const expected = docxText(real).split('Acme').join('Globex').split('grew strongly').join('rose')
        .split('Closing paragraph').join('Closing words').split('\nFigures\n').join('\nFigures\nInserted line\n')
        .split('Name\tValue\n').join('').split('Beta\t20\n').join('Beta\t21\nGamma\t30\n');
    assert.equal(docxText(out), expected);
});

/** Per slide: the text of every shape and the notes, as the suite saves the deck again. */
async function deckText(buffer) {
    const slides = inspectPptx(await openPackage(pptxRoundTrip(buffer)), { view: 'slides' }).slides;
    return slides.map((s) => ({ hidden: s.hidden, shapes: s.shapes.map((sh) => sh.paragraphs ?? sh.table?.cells ?? sh.kind), notes: s.notes }));
}

test('PowerPoint: a suite-saved deck edited in place (notes page added) loads in the suite and reads as expected', { skip, timeout: 600_000 }, async () => {
    const saved = convert(await F.richPptx(), 'rich.pptx', 'pptx:Impress MS PowerPoint 2007 XML');
    assert.ok(saved, 'the suite could not save the generated deck');
    const real = await F.withoutNotes(saved, 3);
    const pkg = await openPackage(real);
    const outcome = applyPptxEdit(pkg, { operations: [
        { op: 'replace_text', find: 'quarterly', replace: 'yearly' },
        { op: 'replace_text', find: 'north', replace: 'South' },
        { op: 'set_shape_text', slide: 2, shape: 'Text 0', paragraphs: ['Short', 'Two lines'] },
        { op: 'set_notes', slide: 1, text: 'First notes' },
        { op: 'set_notes', slide: 3, text: 'Recreated notes' },
    ] });
    assert.equal(outcome.result.ok, true, JSON.stringify(outcome.result));
    const out = await pkg.toBuffer();
    const changes = pkg.changes();
    assert.deepEqual(changes.added, ['ppt/notesSlides/notesSlide3.xml', 'ppt/notesSlides/_rels/notesSlide3.xml.rels']);
    assertPackageDiff(real, out, { touched: changes.touched, added: changes.added, spans: outcome.spans });
    await assertPackageConsistent(out, real);
    const before = await deckText(real);
    const after = await deckText(out);
    const swap = (v) => JSON.parse(JSON.stringify(v).split('quarterly').join('yearly').split('North').join('South'));
    assert.deepEqual(after[0], { ...swap(before[0]), notes: 'First notes' });
    assert.deepEqual(after[1], { ...before[1], shapes: [['Short', 'Two lines'], ...before[1].shapes.slice(1)] });
    assert.deepEqual(after[2], { ...swap(before[2]), notes: 'Recreated notes' });
});
