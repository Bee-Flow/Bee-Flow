// @typecheck
/**
 * office_inspect and office_edit on PowerPoint files, on the metadata of Office files, PDFs and
 * pictures, and on Excel files, end to end at the tool level (integrations/officeFileTools.mts):
 * every stored version differs from its source only in the declared parts.
 *
 * Excel refusals come back like the others ({ errors: [{ i, message }] }); the tool answers them
 * as a plain sentence with the operation number.
 *
 * Run: cd server && node --test integrations/officeFileTools.formats.test.js
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const F = require('../testUtils/ooxmlFixtures');
const M = require('../testUtils/ooxmlMetaFixtures');
const media = require('../testUtils/mediaFixtures');
const { assertPackageDiff, partText, readZipEntries } = require('../testUtils/ooxmlPackageDiff');
const { officeKit } = require('../testUtils/officeToolKit');
const X = require('../testUtils/ooxmlXlsxFixtures');

/** A kit with one kept upload, and the first turn after it. @param {string} name @param {Buffer} bytes @param {string} [type] */
function chatWith(name, bytes, type) {
    const kit = officeKit();
    const upload = kit.upload(name, bytes, type ? { type } : {});
    return { kit, upload, turn: kit.turn([{ role: 'user', content: 'here', attachments: [upload] }]) };
}

test('PowerPoint: inspect the slides, change a shape and the notes; only those slides change', async () => {
    const original = await F.richPptx();
    const { kit, turn } = chatWith('deck.pptx', original);
    const slides = /** @type {any} */ (await kit.inspect(turn, { file: { name: 'deck.pptx' }, view: 'slides', slides: '2' }));
    assert.equal(slides.error, undefined, slides.error);
    const shape = slides.slides[0].shapes.find((/** @type {any} */ s) => s.kind === 'text');
    const out = /** @type {any} */ (await kit.edit(turn, { file: { name: 'deck.pptx' }, operations: [
        { op: 'set_shape_text', slide: 2, shape: shape.id, paragraphs: ['Small box'] },
        { op: 'replace_text', find: 'Mention Acme growth', replace: 'Mention the growth', scope: 'notes' },
    ] }));
    assert.equal(out.error, undefined, out.error);
    assert.equal(out.file.kind, 'presentation');
    assertPackageDiff(original, kit.bytesOf(out.file), { touched: ['ppt/slides/slide2.xml', 'ppt/notesSlides/notesSlide1.xml'] });
});

test('metadata: set_properties and remove_personal_info make one version that touches only the property parts', async () => {
    const original = await M.xlsxWithPeople();
    const { kit, turn } = chatWith('people.xlsx', original);
    const before = JSON.stringify(await kit.inspect(turn, { file: { name: 'people.xlsx' }, view: 'metadata' }));
    assert.ok(before.includes('Cy Tester'));
    const out = /** @type {any} */ (await kit.edit(turn, { file: { name: 'people.xlsx' }, operations: [{ op: 'set_properties', title: 'Budget 2027' }, { op: 'remove_personal_info' }] }));
    assert.equal(out.error, undefined, out.error);
    const v2 = kit.bytesOf(out.file);
    assert.ok(partText(v2, 'docProps/core.xml').includes('Budget 2027'));
    const next = kit.nextTurn(turn);
    const after = JSON.stringify(await kit.inspect(next, { file: { name: 'people.xlsx' }, view: 'metadata' }));
    assert.ok(!after.includes('Cy Tester'), 'the comment author is gone from the new version');
    assert.equal(out.file.officeOf.version, 2);
});

test('PDF: the overview has no author, the metadata view has; its properties change as a new version', async () => {
    const original = await media.pdfWithInfo();
    const { kit, upload, turn } = chatWith('plan.pdf', original);
    const overview = JSON.stringify(await kit.inspect(turn, { file: { name: 'plan.pdf' }, view: 'overview' }));
    assert.ok(!overview.includes('Ada Example'));
    assert.match(overview, /"pages":2/);
    assert.ok(JSON.stringify(await kit.inspect(turn, { file: { name: 'plan.pdf' }, view: 'metadata' })).includes('Ada Example'));
    const out = /** @type {any} */ (await kit.edit(turn, { file: { name: 'plan.pdf' }, operations: [{ op: 'remove_personal_info' }] }));
    assert.equal(out.error, undefined, out.error);
    assert.ok(!kit.bytesOf(out.file).includes(Buffer.from('Ada Example')), 'the author is gone from the bytes');
    assert.deepEqual(kit.files.get(upload.storageKey), original);
    const text = /** @type {any} */ (await kit.edit(turn, { file: { name: 'plan.pdf' }, operations: [{ op: 'replace_text', find: 'Hello', replace: 'Hi' }] }));
    assert.equal(text.error, undefined, text.error);
    assert.deepEqual(text.after, ['Page 1: "Hi"']);
    const wide = /** @type {any} */ (await kit.edit(turn, { file: { name: 'plan.pdf' }, operations: [{ op: 'replace_text', find: 'Second page', replace: 'The second page of this plan' }] }));
    assert.match(wide.error, /much wider .*replace_pages/);
    const other = /** @type {any} */ (await kit.edit(turn, { file: { name: 'plan.pdf' }, operations: [{ op: 'crop_page' }] }));
    assert.match(other.error, /a PDF.s text is changed in place with replace_text, its pages with replace_pages/);
});

test('a picture: metadata in the metadata view only; its edits are the picture operations', async () => {
    const { kit, turn } = chatWith('photo.jpg', await media.jpegWithExif(), 'image/jpeg');
    const overview = /** @type {any} */ (await kit.inspect(turn, { view: 'overview' }));
    assert.equal(overview.facts.gpsPresent, true);
    assert.equal(overview.facts.artist, undefined);
    const metadata = /** @type {any} */ (await kit.inspect(turn, { view: 'metadata' }));
    assert.equal(typeof metadata.metadata.make, 'string');
    assert.equal(metadata.metadata.gps.latitude, undefined, 'no coordinates unless asked');
    const edit = /** @type {any} */ (await kit.edit(turn, { operations: [{ op: 'remove_personal_info' }] }));
    assert.match(edit.error, /a picture changes with crop, grayscale/);
});

/** The parts an Excel edit may change; asserts every other part is byte-identical. @param {Buffer} before @param {Buffer} after */
function assertExcelDiff(before, after) {
    const was = readZipEntries(before).map((e) => e.name);
    const is = readZipEntries(after).map((e) => e.name);
    const removed = was.filter((n) => !is.includes(n));
    const added = is.filter((n) => !was.includes(n));
    assert.deepEqual(removed.filter((n) => n !== 'xl/calcChain.xml'), [], 'only the calculation chain may go');
    assert.deepEqual(added.filter((n) => n !== 'xl/sharedStrings.xml'), [], 'only a shared strings part may come');
    const mayChange = ['xl/worksheets/sheet1.xml', 'xl/tables/table1.xml', 'xl/styles.xml', 'xl/sharedStrings.xml', 'xl/workbook.xml', '[Content_Types].xml', 'xl/_rels/workbook.xml.rels'];
    assertPackageDiff(before, after, { touched: mayChange.filter((p) => was.includes(p) && is.includes(p)), removed, added });
}

test('Excel: inspect, then set_cells + append_column (a margin column) + format_range as one version; a third edit builds on version 2', async () => {
    const original = await X.exceljsWorkbookXlsx();
    const { kit, upload, turn } = chatWith('sales.xlsx', original);
    const overview = /** @type {any} */ (await kit.inspect(turn, { view: 'overview' }));
    assert.equal(overview.error, undefined, overview.error);
    const sales = overview.sheets.find((/** @type {any} */ s) => s.name === 'Sales');
    assert.deepEqual(sales.tables.map((/** @type {any} */ t) => t.name), ['SalesTable']);
    assert.deepEqual(overview.facts.hidden.sheets, [{ name: 'Secret', state: 'veryHidden' }]);
    const cells = /** @type {any} */ (await kit.inspect(turn, { view: 'cells', sheet: 'Sales', range: 'A1:D4' }));
    assert.ok(cells.text.includes('\nA2:D2 | "Pens" | "North" | 3 | 1.5\n'), cells.text);

    const out = /** @type {any} */ (await kit.edit(turn, { operations: [
        { op: 'set_cells', sheet: 'Sales', cells: { C2: 5 } },
        { op: 'append_column', sheet: 'Sales', header: 'Margin', formula: '=C2*D2*0.2', numberFormat: '0.00' },
        { op: 'format_range', sheet: 'Sales', range: 'A1:E1', bold: true },
    ] }));
    assert.equal(out.error, undefined, out.error);
    assert.deepEqual(out.applied.map((/** @type {any} */ a) => a.i), [1, 2, 3]);
    assert.ok(out.warnings.some((/** @type {any} */ w) => w.kind === 'note' && w.detail.startsWith('Excel recalculates the formulas')), 'recalcOnOpen is passed on as a sentence');
    assert.equal(out.file.kind, 'spreadsheet');
    const v2 = kit.bytesOf(out.file);
    assertExcelDiff(original, v2);
    assert.deepEqual(kit.files.get(upload.storageKey), original, 'the original is untouched');

    const next = kit.nextTurn(turn);
    const after = /** @type {any} */ (await kit.inspect(next, { view: 'cells', sheet: 'Sales', range: 'A1:G4' }));
    assert.equal(after.file.version, 2);
    assert.ok(after.text.includes('A1:E1 | "Item" | "Region" | "Qty" | "Price" | "Margin"'), after.text);
    assert.match(after.text, /It is not empty/, 'formulas waiting for a recalculation are explained');

    const third = /** @type {any} */ (await kit.edit(next, { operations: [{ op: 'set_cells', sheet: 'Sales', cells: { D2: 2 } }] }));
    assert.equal(third.error, undefined, third.error);
    assert.equal(third.file.officeOf.version, 3);
    assert.deepEqual(third.file.officeOf.derivedFrom, { name: 'sales.xlsx', version: 2 });
    assertExcelDiff(v2, kit.bytesOf(third.file));
});

test('Excel: a refusal of the Excel handler reaches the model as a plain sentence, and nothing is stored', async () => {
    const { kit, turn } = chatWith('sales.xlsx', await X.exceljsWorkbookXlsx());
    const out = /** @type {any} */ (await kit.edit(turn, { operations: [{ op: 'set_cells', sheet: 'Locked', cells: { A1: 'changed' } }] }));
    assert.match(out.error, /protected/);
    assert.deepEqual(out.errors.map((/** @type {any} */ e) => e.i), [1]);
    assert.equal(turn.cards.length, 0);
    const placeholder = /** @type {any} */ (await kit.edit(turn, { operations: [{ op: 'set_cells', sheet: 'Sales', cells: { A2: '[person_2]' } }] }));
    assert.match(placeholder.error, /privacy placeholder \[person_2\]/);
    const ok = /** @type {any} */ (await kit.edit(turn, { operations: [{ op: 'set_cells', sheet: 'Locked', cells: { A1: 'changed' } }], acknowledge: ['protected_sheet'] }));
    assert.equal(ok.error, undefined, ok.error);
});
