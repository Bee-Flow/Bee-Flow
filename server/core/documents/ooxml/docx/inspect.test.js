'use strict';
/**
 * core/documents/ooxml/docx/inspect.mts: what a Word document holds (headings, paragraphs with
 * ids, tables, headers and footers, fields, comments, tracked changes, content controls, notes,
 * track changes on or off), paged by the inspect caps, without changing anything.
 *
 * Run: cd server && node --test core/documents/ooxml/docx/inspect.test.js
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { openPackage } = require('../package.mts');
const { inspectDocx } = require('./inspect.mts');
const F = require('../../../../testUtils/ooxmlFixtures');

let base;
test.before(async () => { base = await F.richDocx(); });

test('overview: headings, tables, headers and footers with ids, fields, comments, tracked changes, content controls, notes', async () => {
    const pkg = await openPackage(base);
    const o = inspectDocx(pkg, {});
    const h = pkg.sourceHash.slice(0, 8);
    assert.equal(o.packageHash, pkg.sourceHash);
    assert.deepEqual(o.headings, [{ id: `p3@${h}`, level: 1, text: 'Introduction' }, { id: `p9@${h}`, level: 2, text: 'Figures' }]);
    assert.deepEqual(o.tables, [{ index: 1, rows: 3, columns: 2, firstRow: ['Name', 'Amount'] }]);
    assert.deepEqual(o.sections, [{
        number: 1,
        headers: [{ type: 'default', story: 'header1', paragraphs: [{ id: `header1:p1@${h}`, text: 'Acme report' }] }],
        footers: [{ type: 'default', story: 'footer1', paragraphs: [{ id: `footer1:p1@${h}`, text: 'Page  of Acme' }] }],
    }]);
    assert.deepEqual(o.fields, { TOC: 1, PAGE: 1 });
    assert.equal(o.tableOfContents, true);
    assert.equal(o.comments, 1);
    assert.deepEqual(o.trackedChanges, { insertions: 1, deletions: 1, formatting: 0 });
    assert.deepEqual(o.contentControls, { count: 1, items: [{ alias: 'Client', tag: 'client' }] });
    assert.equal(o.footnotes, 1);
    assert.equal(o.trackRevisions, false);
    // docx 9.21 stores Word's lowercase display name alongside the mixed-case style ID.
    assert.ok(o.paragraphStyles.some((s) => s.id === 'Heading2' && s.name === 'heading 2'));
    assert.deepEqual(pkg.changes(), { touched: [], added: [], removed: [] });
});

test('outline: body paragraphs and tables in order; deleted text left out; contents lines marked as fields', async () => {
    const o = inspectDocx(await openPackage(await F.withParaIds(base)), { view: 'outline' });
    assert.deepEqual(o.blocks.slice(0, 3), [
        { type: 'paragraph', id: '1A2B0001', style: 'TOC1', text: 'Introduction\t1', field: true },
        { type: 'paragraph', id: '1A2B0002', style: 'TOC2', text: 'Figures\t1', field: true },
        { type: 'paragraph', id: '1A2B0003', style: 'Heading1', text: 'Introduction', level: 1 },
    ]);
    const texts = o.blocks.filter((b) => b.type === 'paragraph').map((b) => b.text);
    assert.ok(texts.includes('Kept added tail'));
    assert.ok(texts.includes('Client: Acme Corp'));
    assert.deepEqual(o.blocks.find((b) => b.type === 'table'), { type: 'table', index: 1, rows: 3, columns: 2, cells: [['Name', 'Amount'], ['Acme', '10'], ['Beta', '20']] });
    assert.equal(o.nextCursor, null);
});

test('paging: OFFICE_INSPECT_MAX_ROWS caps a page; the cursor and a paragraph id continue it', async (t) => {
    t.after(() => { delete process.env.OFFICE_INSPECT_MAX_ROWS; });
    process.env.OFFICE_INSPECT_MAX_ROWS = '4';
    const pkg = await openPackage(base);
    const first = inspectDocx(pkg, { view: 'outline' });
    assert.equal(first.blocks.length, 4);
    assert.equal(first.nextCursor, '4');
    const second = inspectDocx(pkg, { view: 'outline', cursor: first.nextCursor });
    assert.equal(second.blocks[0].text, 'See the Acme site for details.');
    const from = inspectDocx(pkg, { view: 'outline', from: first.blocks[2].id });
    assert.equal(from.blocks[0].text, 'Introduction');
    const table = inspectDocx(pkg, { view: 'outline', cursor: '12' }).blocks[0];
    assert.equal(table.type, 'table');
    assert.equal(table.rowsShown, undefined);
});

test('a file that is not a Word document is refused with a sentence', async () => {
    await assert.rejects(async () => inspectDocx(await openPackage(await F.pptxgenjsPptx())), { code: 'unsupported_format', message: 'This file is not a Word document.' });
});
