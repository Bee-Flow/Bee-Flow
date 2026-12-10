'use strict';
/**
 * core/documents/ooxml/docx/edit.mts: Word operations change only what they name. Every edit
 * is checked with assertPackageDiff (only the declared parts touched, everything outside the
 * spliced spans identical) and the result is opened again with mammoth, whose text and HTML of
 * the untouched paragraphs must read exactly as before.
 *
 * Run: cd server && node --test core/documents/ooxml/docx/edit.test.js
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const mammoth = require('mammoth');
const { openPackage } = require('../package.mts');
const { applyDocxEdit, TRACKED_REFUSAL } = require('./edit.mts');
const { inspectDocx } = require('./inspect.mts');
const F = require('../../../../testUtils/ooxmlFixtures');
const { assertPackageDiff, assertPackageConsistent, partText } = require('../../../../testUtils/ooxmlPackageDiff');

let base;
test.before(async () => { base = await F.richDocx(); });

async function edit(buffer, operations, extra = {}) {
    const pkg = await openPackage(buffer);
    const outcome = applyDocxEdit(pkg, { operations, ...extra });
    return { ...outcome, out: outcome.changed ? await pkg.toBuffer() : null, changes: pkg.changes(), hash8: pkg.sourceHash.slice(0, 8) };
}

/** The id of the body paragraph whose text is `text`. */
async function idOf(buffer, text) {
    const outline = inspectDocx(await openPackage(buffer), { view: 'outline' });
    const block = outline.blocks.find((b) => b.type === 'paragraph' && b.text === text);
    assert.ok(block, `no paragraph "${text}"`);
    return block.id;
}

const raw = async (buffer) => (await mammoth.extractRawText({ buffer })).value;
const html = async (buffer) => (await mammoth.convertToHtml({ buffer })).value;

function checkDiff(before, after, spans, touched) {
    assertPackageDiff(before, after, { touched, spans });
}

test('replace_text across runs with other formatting, in body, header, footer and footnote; nothing else changes', async () => {
    const r = await edit(base, [{ op: 'replace_text', find: 'Acme', replace: 'Globex' }, { op: 'replace_text', find: 'grew strongly', replace: 'rose sharply' }]);
    assert.equal(r.result.ok, true);
    const touched = ['word/document.xml', 'word/header1.xml', 'word/footer1.xml', 'word/footnotes.xml'];
    assert.deepEqual(r.changes, { touched, added: [], removed: [] });
    checkDiff(base, r.out, r.spans, touched);
    await assertPackageConsistent(r.out, base);
    const before = await raw(base);
    assert.equal(await raw(r.out), before.split('Acme').join('Globex').split('grew strongly').join('rose sharply'));
    const after = await html(r.out);
    assert.ok(after.includes('Revenue <strong>rose sharply</strong><em> at Globex</em>'), after);
    assert.ok(after.includes('<a href="https://example.com">the Globex site</a>'), 'a match inside a hyperlink changes, the link stays');
    assert.equal(r.result.applied[1].summary, 'Replaced 1 match of "grew strongly".');
});

test('a match in a field result, a table of contents or across an edge is reported with its reason; a heading change warns about the contents', async () => {
    const r = await edit(base, [{ op: 'replace_text', find: 'Introduction', replace: 'Overview' }, { op: 'replace_text', find: 'see the acme', replace: 'x' }, { op: 'replace_text', find: 'Kept added', replace: 'y' }]);
    assert.equal(r.result.ok, true);
    assert.deepEqual(r.result.notChanged.map((n) => [n.i, n.text, n.reason.slice(0, 40)]), [
        [1, 'Introduction\t1', 'The text is part of a field (such as a p'],
        [2, 'See the Acme site for details.', 'The text runs across the edge of a hyper'],
        [3, 'Kept added tail', 'The text runs across a tracked change.'],
    ]);
    assert.equal(r.result.applied[0].summary, 'Replaced 1 of 2 matches of "Introduction"; the others could not be changed (see notChanged).');
    assert.deepEqual(r.result.warnings, ['This document has a table of contents. It shows the old headings until it is updated in Word (References, Update Table).']);
    assert.ok((await html(r.out)).includes('<h1>Overview</h1>'));
    checkDiff(base, r.out, r.spans, ['word/document.xml']);
});

test('set_paragraph_text keeps the paragraph (list numbering) and the first run properties; tabs and breaks become elements', async () => {
    const id = await idOf(base, 'First Acme item');
    const r = await edit(base, [{ op: 'set_paragraph_text', paragraphId: id, text: 'Renewed\tline\nnext' }]);
    checkDiff(base, r.out, r.spans, ['word/document.xml']);
    const before = await html(base);
    const after = await html(r.out);
    assert.equal(after, before.split('First Acme item').join('Renewed\tline<br />next'));
});

test('set_paragraph_text is refused for a paragraph with a hyperlink, a comment, a footnote reference or a table of contents line', async () => {
    const ids = await Promise.all(['See the Acme site for details.', 'Acme review', 'Revenue grew strongly at Acme', 'Introduction\t1'].map((t) => idOf(base, t)));
    for (const [id, words] of [[ids[0], 'holds a hyperlink'], [ids[1], 'has a comment'], [ids[2], 'holds a picture, symbol, footnote reference'], [ids[3], 'holds a field']]) {
        const r = await edit(base, [{ op: 'set_paragraph_text', paragraphId: id, text: 'x' }]);
        assert.equal(r.result.ok, false);
        assert.ok(r.result.errors[0].message.includes(words), r.result.errors[0].message);
        assert.equal(r.out, null);
    }
});

test('insert_paragraph_after: after a heading the style that follows it, or a named style; an unknown style is refused', async () => {
    const heading = await idOf(base, 'Introduction');
    const closing = await idOf(base, 'Closing paragraph');
    const r = await edit(base, [
        { op: 'insert_paragraph_after', paragraphId: heading, text: 'Plain words' },
        { op: 'insert_paragraph_after', paragraphId: closing, text: 'Appendix', style: 'heading 2' },
    ]);
    checkDiff(base, r.out, r.spans, ['word/document.xml']);
    const after = await html(r.out);
    assert.ok(after.includes('<h1>Introduction</h1><p>Plain words</p>'), after);
    assert.ok(after.includes('<p>Closing paragraph</p><h2>Appendix</h2>'), after);
    const bad = await edit(base, [{ op: 'insert_paragraph_after', paragraphId: closing, text: 'x', style: 'Fancy' }]);
    assert.match(bad.result.errors[0].message, /^There is no paragraph style "Fancy" in this document\. Styles it has: Normal, /);
});

test('delete_paragraph removes one paragraph; it refuses one with a comment, a footnote, a contents line or the only one of a cell', async () => {
    const closing = await idOf(base, 'Closing paragraph');
    const r = await edit(base, [{ op: 'delete_paragraph', paragraphId: closing }]);
    checkDiff(base, r.out, r.spans, ['word/document.xml']);
    assert.equal(await raw(r.out), (await raw(base)).split('Closing paragraph\n\n').join(''));
    const withIds = await F.withParaIds(base);
    const cellPara = '1A2B000D';
    for (const [text, words] of [['Acme review', 'has a comment'], ['Revenue grew strongly at Acme', 'footnote'], ['Figures\t1', 'table of contents']]) {
        const refused = await edit(base, [{ op: 'delete_paragraph', paragraphId: await idOf(base, text) }]);
        assert.ok(refused.result.errors[0].message.includes(words), refused.result.errors[0].message);
    }
    const cell = await edit(withIds, [{ op: 'delete_paragraph', paragraphId: cellPara }]);
    assert.ok(cell.result.errors[0].message.endsWith('is the only paragraph in its table cell, so it cannot be deleted here.'), cell.result.errors[0].message);
});

test('set_table_cell keeps the cell formatting; add_table_row copies the last row with new texts', async () => {
    const r = await edit(base, [{ op: 'set_table_cell', table: 1, row: 1, column: 2, text: 'Total' }, { op: 'add_table_row', table: 1, cells: ['Gamma', '30'] }]);
    assert.equal(r.result.ok, true, JSON.stringify(r.result));
    checkDiff(base, r.out, r.spans, ['word/document.xml']);
    const after = await html(r.out);
    assert.ok(after.includes('<td><p><strong>Total</strong></p></td></tr>'), after);
    assert.ok(after.includes('<tr><td><p>Beta</p></td><td><p>20</p></td></tr><tr><td><p>Gamma</p></td><td><p>30</p></td></tr></table>'), after);
    const outline = inspectDocx(await openPackage(r.out), { view: 'outline' });
    assert.deepEqual(outline.blocks.find((b) => b.type === 'table').cells, [['Name', 'Total'], ['Acme', '10'], ['Beta', '20'], ['Gamma', '30']]);
    for (const [op, words] of [[{ op: 'set_table_cell', table: 2, row: 1, column: 1, text: 'x' }, 'There is no table 2; this document has 1 table.'], [{ op: 'set_table_cell', table: 1, row: 9, column: 1, text: 'x' }, 'Table 1 has 3 rows; there is no row 9.'], [{ op: 'add_table_row', table: 1, cells: ['a', 'b', 'c'] }, 'The last row of table 1 has 2 cells; 3 texts were given.']]) {
        assert.equal((await edit(base, [op])).result.errors[0].message, words);
    }
});

test('insert_table inserts a native table after the named paragraph', async () => {
    const paragraphId = await idOf(base, 'Closing paragraph');
    const edited = await edit(base, [{ op: 'insert_table', paragraphId, rows: [['Onderdeel', 'Status'], ['A & B', 'Gereed']] }]);
    assert.equal(edited.result.ok, true, JSON.stringify(edited.result));
    const xml = partText(edited.out, 'word/document.xml');
    assert.match(xml, /Closing paragraph<\/w:t><\/w:r><\/w:p><w:tbl>/);
    assert.match(xml, /<w:t>A &amp; B<\/w:t>/);
});

test('with track changes on, an edit needs the untracked_edit acknowledgement', async () => {
    const tracked = await F.withTrackRevisions(base);
    const ops = [{ op: 'replace_text', find: 'Closing', replace: 'Final' }];
    const refused = await edit(tracked, ops);
    assert.deepEqual(refused.result, { ok: false, errors: [{ message: TRACKED_REFUSAL }] });
    assert.equal(inspectDocx(await openPackage(tracked), {}).trackRevisions, true);
    const done = await edit(tracked, ops, { acknowledge: ['untracked_edit'] });
    assert.equal(done.result.ok, true);
    assert.deepEqual(done.result.warnings, ['Track changes is on in this document; this edit is not marked as tracked changes.']);
    checkDiff(tracked, done.out, done.spans, ['word/document.xml']);
});

test('all or nothing: a conflict or a bad operation leaves the file untouched; replacements in one paragraph combine', async () => {
    const id = await idOf(base, 'Closing paragraph');
    const conflict = await edit(base, [{ op: 'replace_text', find: 'Closing', replace: 'Final' }, { op: 'set_paragraph_text', paragraphId: id, text: 'x' }]);
    assert.equal(conflict.result.ok, false);
    assert.match(conflict.result.errors[0].message, /^Operations 1 and 2 both change paragraph p\d+@[0-9a-f]{8}\./);
    assert.deepEqual(conflict.changes, { touched: [], added: [], removed: [] });
    const unknown = await edit(base, [{ op: 'replace_text', find: 'a', replace: 'b' }, { op: 'rotate_page' }]);
    assert.deepEqual(unknown.result.errors, [{ i: 2, message: 'Operation 2: "rotate_page" is not an operation for Word documents. The operations: replace_text, set_paragraph_text, insert_paragraph_after, delete_paragraph, set_table_cell, add_table_row, insert_table, set_style, apply_style, clear_direct_formatting, format_paragraph, format_runs, set_theme, set_table_style, format_table, set_page_setup, insert_picture, replace_picture.' }]);
    assert.equal(unknown.out, null);
    const both = await edit(base, [{ op: 'replace_text', find: 'Closing', replace: 'Final' }, { op: 'replace_text', find: 'paragraph', replace: 'words' }]);
    assert.ok((await raw(both.out)).includes('Final words'));
});

test('paragraph ids: an ordinal id of another version is refused; w14:paraId ids work across versions', async () => {
    const id = await idOf(base, 'Closing paragraph');
    const changed = (await edit(base, [{ op: 'replace_text', find: 'Beta', replace: 'Delta' }])).out;
    const stale = await edit(changed, [{ op: 'delete_paragraph', paragraphId: id }]);
    assert.equal(stale.result.errors[0].message, `Paragraph ${id} belongs to another version of this document. Inspect the document again to get the current paragraph ids.`);
    const withIds = await F.withParaIds(base);
    const paraId = await idOf(withIds, 'Closing paragraph');
    assert.equal(paraId, '1A2B0013');
    const next = (await edit(withIds, [{ op: 'replace_text', find: 'Beta', replace: 'Delta' }])).out;
    const r = await edit(next, [{ op: 'set_paragraph_text', paragraphId: paraId.toLowerCase(), text: 'The end' }]);
    assert.ok((await raw(r.out)).includes('The end'));
});

test('operation limits and shapes are checked before anything is read', async (t) => {
    t.after(() => { delete process.env.OFFICE_EDIT_MAX_OPS; });
    process.env.OFFICE_EDIT_MAX_OPS = '1';
    const many = await edit(base, [{ op: 'replace_text', find: 'a', replace: 'b' }, { op: 'replace_text', find: 'c', replace: 'd' }]);
    assert.equal(many.result.errors[0].message, 'One edit can hold at most 1 operations; this one has 2. Split it into smaller edits.');
    delete process.env.OFFICE_EDIT_MAX_OPS;
    const shapes = await edit(base, [{ op: 'replace_text', find: '', replace: 'b' }, { op: 'set_table_cell', table: 0, row: 1, column: 1, text: 'x' }, {}]);
    assert.deepEqual(shapes.result.errors.map((e) => e.message), [
        'Operation 3 needs an "op" naming what to do.',
    ]);
    const fields = await edit(base, [{ op: 'replace_text', find: '', replace: 'b' }, { op: 'set_table_cell', table: 0, row: 1, column: 1, text: 'x' }]);
    assert.deepEqual(fields.result.errors.map((e) => e.message), [
        'Operation 1 (replace_text) needs "find" as non-empty text.',
        'Operation 2 (set_table_cell) needs "table" as a number from 1 up.',
    ]);
});

test('through the worker job table: docx.inspect and docx.edit', async () => {
    const { runOoxmlJobInProcess } = require('../worker.mts');
    const inspected = await runOoxmlJobInProcess({ handler: 'docx.inspect', buffer: base, args: { view: 'overview' } });
    assert.equal(inspected.output, null);
    assert.equal(inspected.result.tableOfContents, true);
    const edited = await runOoxmlJobInProcess({ handler: 'docx.edit', buffer: base, args: { operations: [{ op: 'replace_text', find: 'Beta', replace: 'Delta' }] } });
    assert.deepEqual(edited.changes, { touched: ['word/document.xml'], added: [], removed: [] });
    assert.ok((await raw(edited.output)).includes('Delta'));
    const none = await runOoxmlJobInProcess({ handler: 'docx.edit', buffer: base, args: { operations: [{ op: 'replace_text', find: 'Zebra', replace: 'x' }] } });
    assert.equal(none.output, null);
    assert.equal(none.result.applied[0].summary, 'No match for "Zebra".');
});

test('Word-written markup: rsid attributes and proofing marks that split a word do not stop a replacement', async () => {
    const plain = '<w:p><w:r><w:t xml:space="preserve">Closing paragraph</w:t></w:r></w:p>';
    const wordStyle = '<w:p w:rsidR="00A1" w:rsidRDefault="00A1"><w:r w:rsidRPr="00B2"><w:t xml:space="preserve">Closing </w:t></w:r><w:proofErr w:type="spellStart"/>'
        + '<w:r w:rsidRPr="00C3"><w:t>para</w:t></w:r><w:r w:rsidRPr="00C3"><w:rPr><w:lang w:val="nl-NL"/></w:rPr><w:t>graph</w:t></w:r><w:proofErr w:type="spellEnd"/></w:p>';
    const before = await F.editPart(base, 'word/document.xml', (xml) => {
        assert.ok(xml.includes(plain));
        return xml.split(plain).join(wordStyle);
    });
    const r = await edit(before, [{ op: 'replace_text', find: 'paragraph', replace: 'section' }]);
    checkDiff(before, r.out, r.spans, ['word/document.xml']);
    const xml = require('../../../../testUtils/ooxmlPackageDiff').partText(r.out, 'word/document.xml');
    assert.ok(xml.includes('<w:proofErr w:type="spellStart"/><w:r w:rsidRPr="00C3"><w:t>section</w:t></w:r><w:proofErr w:type="spellEnd"/></w:p>'), 'the first run keeps its attributes, the emptied run is gone');
    assert.equal(await raw(r.out), (await raw(before)).split('Closing paragraph').join('Closing section'));
});
