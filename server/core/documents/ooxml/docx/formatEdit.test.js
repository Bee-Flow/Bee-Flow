'use strict';
/**
 * core/documents/ooxml/docx: formatting a Word document in place. "Tidy up this document" on a
 * messy file is one edit (styles, clear direct formatting, table style, page setup) that leaves the
 * text as it was, removes the direct formatting the styles view reported, keeps every part it does
 * not name byte-identical and writes every touched element in schema order (assertPackageDiff).
 *
 * Run: cd server && node --test core/documents/ooxml/docx/formatEdit.test.js
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const mammoth = require('mammoth');
const { openPackage } = require('../package.mts');
const { applyDocxEdit, TRACKED_REFUSAL } = require('./edit.mts');
const { inspectDocx } = require('./inspect.mts');
const { SIGNED_REFUSAL } = require('./signature.mts');
const D = require('../../../../testUtils/ooxmlDocxFixtures');
const F = require('../../../../testUtils/ooxmlFixtures');
const { assertPackageDiff, partText } = require('../../../../testUtils/ooxmlPackageDiff');

let messy;
test.before(async () => { messy = await D.messyDocx(); });

async function edit(buffer, operations, extra = {}) {
    const pkg = await openPackage(buffer);
    const outcome = applyDocxEdit(pkg, { operations, ...extra });
    return { ...outcome, out: outcome.changed ? await pkg.toBuffer() : null, changes: pkg.changes() };
}

const styles = async (buffer, args = {}) => inspectDocx(await openPackage(buffer), { view: 'styles', ...args }).text;
const raw = async (buffer) => (await mammoth.extractRawText({ buffer })).value;
const html = async (buffer) => (await mammoth.convertToHtml({ buffer })).value;
const densityOf = (text) => Number(/direct formatting: (\d+)%/.exec(text)?.[1]);

const TIDY = [
    { op: 'set_style', style: 'Normal', font: 'Calibri', size: 11, spaceAfter: 8, lineSpacing: 1.15 },
    { op: 'set_style', style: 'Heading 1', font: 'Calibri Light', size: 16, color: 'accent1', spaceBefore: 12, keepWithNext: true },
    { op: 'set_style', style: 'heading 2', size: 13, bold: true, color: 'accent1', keepWithNext: true },
    { op: 'clear_direct_formatting', match: { all: true } },
    { op: 'set_table_style', tables: 'all', style: 'Grid Table 4 Accent 1' },
    { op: 'set_page_setup', size: 'A4', orientation: 'portrait', margins: 2.5 },
];

test('tidy up: one edit makes the messy document consistent; text, bold, italic and the link stay; only document and styles change', async () => {
    const before = await styles(messy);
    assert.ok(densityOf(before) > 50, before);
    const r = await edit(messy, TIDY);
    assert.equal(r.result.ok, true, JSON.stringify(r.result));
    assert.deepEqual(r.changes, { touched: ['word/document.xml', 'word/styles.xml'], added: [], removed: [] });
    assertPackageDiff(messy, r.out, { touched: r.changes.touched, spans: r.spans });
    const after = await styles(r.out);
    assert.equal(densityOf(after), 0, after);
    assert.ok(after.includes('Normal ×') && after.includes('Calibri 11'), after);
    assert.ok(after.includes('t1 3×2 GridTable4-Accent1'), after);
    assert.equal(await raw(r.out), await raw(messy));
    const page = await html(r.out);
    assert.ok(page.includes('<strong>grew</strong>') && page.includes('<em> strongly</em>'), page);
    assert.ok(page.includes('<a href="https://example.com">the website</a>'), page);
    assert.equal(r.result.applied.length, 6);
    assert.ok(r.result.after.some((line) => line.startsWith('direct formatting now: 0%')), r.result.after.join('\n'));
    assert.ok(r.result.changed.includes('t1'));
    assert.ok(r.result.changed.some((ref) => ref.startsWith('p:1A2B')));
});

test('the added table style is a real definition; set_style writes theme colours and keeps elements in schema order', async () => {
    const r = await edit(messy, TIDY);
    const xml = await partText(r.out, 'word/styles.xml');
    assert.ok(xml.includes('w:styleId="GridTable4-Accent1"') && xml.includes('w:type="firstRow"') && xml.includes('w:type="band1Horz"'));
    assert.equal(xml.split('w:styleId="GridTable4-Accent1"').length, 2, 'added once');
    assert.ok(xml.includes('w:themeColor="accent1"'));
    const doc = await partText(r.out, 'word/document.xml');
    assert.ok(doc.includes('<w:tblStyle w:val="GridTable4-Accent1"/>') && !doc.includes('<w:tblBorders>'), 'direct borders go so the style shows');
});

test('a paragraph with nothing to clear stays byte-identical; format_paragraph and apply_style on one paragraph merge into one w:pPr', async () => {
    const outline = inspectDocx(await openPackage(messy), { view: 'outline' });
    const [, second] = outline.blocks.filter((b) => b.type === 'paragraph');
    const r = await edit(messy, [
        { op: 'apply_style', refs: [`p:${second.id}`], style: 'Heading 2' },
        { op: 'format_paragraph', refs: [`p:${second.id}`], align: 'center', spaceAfter: 6 },
    ]);
    assert.equal(r.result.ok, true, JSON.stringify(r.result));
    assertPackageDiff(messy, r.out, { touched: ['word/document.xml'], spans: r.spans });
    assert.equal(r.spans['word/document.xml'].length, 1, 'one splice for the one paragraph');
    const doc = await partText(r.out, 'word/document.xml');
    assert.ok(doc.includes('<w:pPr><w:pStyle w:val="Heading2"/><w:spacing w:after="120" w:before="0"/><w:jc w:val="center"/></w:pPr>'), doc.slice(0, 2000));
});

test('track changes on and a signed file keep their acknowledgement', async () => {
    const tracked = await F.withTrackRevisions(messy);
    const refused = await edit(tracked, [{ op: 'set_style', style: 'Normal', size: 11 }]);
    assert.deepEqual(refused.result, { ok: false, errors: [{ message: TRACKED_REFUSAL }] });
    const ok = await edit(tracked, [{ op: 'set_style', style: 'Normal', size: 11 }], { acknowledge: ['untracked_edit'] });
    assert.equal(ok.result.ok, true);
    assert.ok(ok.result.warnings.some((w) => w.includes('not marked as tracked changes')));
    const signed = await F.withSignature(messy);
    const no = await edit(signed, [{ op: 'clear_direct_formatting' }]);
    assert.deepEqual(no.result, { ok: false, errors: [{ message: SIGNED_REFUSAL }] });
});

test('a malformed or near-named operation is refused with its signature and an example; nothing is stored', async () => {
    const bad = await edit(messy, [{ op: 'set_style', style: 'Normal', size: 'big' }]);
    assert.equal(bad.result.ok, false);
    assert.match(bad.result.errors[0].message, /^Operation 1 \(set_style\): "size" must be a number\. Signature: set_style \{style.* Example: \{"op":"set_style"/);
    const near = await edit(messy, [{ op: 'set_margins', margins: 2 }]);
    assert.match(near.result.errors[0].message, /use set_page_setup: set_page_setup \{sections\?/);
    const style = await edit(messy, [{ op: 'apply_style', match: { all: true }, style: 'Fancy' }]);
    assert.match(style.result.errors[0].message, /there is no paragraph style "Fancy"/);
    const ref = await edit(messy, [{ op: 'format_runs', refs: ['p:DEADBEEF'], bold: true }]);
    assert.match(ref.result.errors[0].message, /There is no paragraph DEADBEEF/);
    const overlap = await edit(messy, [
        { op: 'set_paragraph_text', paragraphId: '1A2B0002', text: 'New text' },
        { op: 'format_runs', refs: ['p:1A2B0002'], bold: true },
    ]);
    assert.equal(overlap.result.ok, false);
    assert.match(overlap.result.errors[0].message, /overlap/);
});

test('set_page_setup warns when a table becomes wider than the text; landscape swaps the page', async () => {
    const r = await edit(messy, [{ op: 'set_page_setup', margins: { left: 6, right: 6 } }]);
    assert.equal(r.result.ok, true);
    assert.ok(r.result.warnings.some((w) => w.startsWith('Table t1 is 15.9 cm wide, wider than the 9 cm between the margins')), r.result.warnings.join('\n'));
    const wide = await edit(messy, [{ op: 'set_page_setup', orientation: 'landscape' }]);
    const doc = await partText(wide.out, 'word/document.xml');
    assert.ok(doc.includes('<w:pgSz w:w="16838" w:h="11906" w:orient="landscape"/>'), doc.slice(doc.indexOf('<w:sectPr')));
});

test('set_theme changes the theme part only and says how much follows it', async () => {
    const r = await edit(messy, [{ op: 'set_theme', fonts: { major: 'Georgia' }, colors: { accent1: '#0F766E' } }]);
    assert.equal(r.result.ok, true, JSON.stringify(r.result));
    assert.deepEqual(r.changes.touched, ['word/theme/theme1.xml']);
    assertPackageDiff(messy, r.out, { touched: r.changes.touched, spans: r.spans });
    assert.match(r.result.applied[0].summary, /take their font from the theme/);
});

test('the styles summary of a 30-page document stays under 2,500 characters', async () => {
    const text = await styles(await D.longDocx(30));
    assert.ok(text.length < 2500, `${text.length} chars:\n${text}`);
    assert.ok(text.includes('paragraph styles in use:') && text.includes('direct formatting:'));
});

/** A memo whose paragraphs have no w14:paraId (ordinal ids), each label in one run with its value: "Aan: Iedereen". */
async function memoDocx() {
    const d = require('docx');
    const lines = ['Aan: Alle collega\'s', 'Van: De directie', 'Datum: 3 december', 'Onderwerp: Vakantie', 'Beste collega\'s, van Aan tot Z.'];
    const doc = new d.Document({ sections: [{ children: [
        new d.Paragraph({ heading: d.HeadingLevel.HEADING_1, children: [new d.TextRun('Memo')] }),
        ...lines.map((text) => new d.Paragraph({ children: [new d.TextRun(text)] })),
    ] }] });
    return d.Packer.toBuffer(doc);
}

test('format_runs with find makes only that text bold: the label of a line, not its value; the review shows the lines', async () => {
    const memo = await memoDocx();
    const r = await edit(memo, [{ op: 'format_runs', match: { all: true }, find: 'Aan:', bold: true }, { op: 'format_runs', match: { all: true }, find: 'Van:', bold: true }]);
    assert.equal(r.result.ok, true, JSON.stringify(r.result));
    const page = await html(r.out);
    assert.ok(page.includes('<strong>Aan:</strong> Alle collega'), page);
    assert.ok(page.includes('<strong>Van:</strong> De directie'), page);
    assert.ok(!page.includes('<strong>Aan: Alle'), 'the value stays plain');
    assert.ok(page.includes('van Aan tot Z.'), 'text that does not match stays as it was');
    assert.equal(await raw(r.out), await raw(memo), 'the words are the same');
    assert.match(r.result.applied[0].summary, /1 match/);
    assert.ok(r.result.after.some((line) => line.includes('"Aan: Alle collega') && /bold/.test(line)), `the review names the changed line and its look:\n${r.result.after.join('\n')}`);
    const none = await edit(memo, [{ op: 'format_runs', match: { all: true }, find: 'Nergens:', bold: true }]);
    assert.equal(none.result.ok, true);
    assert.match(none.result.applied[0].summary, /No text "Nergens:"/);
    assert.equal(none.out, null, 'nothing changed, nothing stored');
});
