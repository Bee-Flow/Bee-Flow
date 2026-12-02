'use strict';
/**
 * core/documents/ooxml/docx: the styles view (summary and per-paragraph lines) and the selection
 * block for paragraphs and table cells, through the worker jobs as the tool layer calls them.
 *
 * Run: cd server && node --test core/documents/ooxml/docx/selection.test.js
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { openPackage } = require('../package.mts');
const { runOoxmlJobInProcess } = require('../worker.mts');
const { openDocx } = require('./model.mts');
const { describeSelection } = require('./selection.mts');
const D = require('../../../../testUtils/ooxmlDocxFixtures');

let messy;
test.before(async () => { messy = await D.messyDocx(); });

test('selection of three paragraphs: their style and direct formatting, the styles, the neighbours, how to edit them; under 800 characters', async () => {
    const model = openDocx(await openPackage(messy));
    const refs = ['p:1A2B0002', 'p:1A2B0003', 'p:1A2B0004'];
    const s = describeSelection(model, refs, { file: 'Report.docx v3 = latest' });
    assert.ok(s.text.length < 800, `${s.text.length} chars:\n${s.text}`);
    const lines = s.text.split('\n');
    assert.equal(lines[0], 'Selection (Report.docx v3 = latest; Word; sizes pt, lengths cm):');
    assert.match(lines[1], /^p:1A2B0002 Normal ".{1,41}" direct: Arial 12 #333333 \(mixed\) · before 0 after 18$/);
    assert.ok(lines.some((l) => l.startsWith('styles: Normal: ')));
    assert.ok(lines.some((l) => l.startsWith('around: before p:1A2B0001 Heading1 "Annual report" · after p:1A2B0005 Normal')), s.text);
    assert.ok(lines.some((l) => /^same style elsewhere: Normal \d+ more paragraphs$/.test(l)), s.text);
    assert.ok(s.text.endsWith('Edit with target {refs:["p:1A2B0002","p:1A2B0003","p:1A2B0004"]} (format_paragraph, format_runs, apply_style); every Normal paragraph at once: set_style.'), s.text);
    assert.deepEqual(s.roles, { 'p:1A2B0002': 'paragraph', 'p:1A2B0003': 'paragraph', 'p:1A2B0004': 'paragraph' });
});

test('docx.selection job: cells of a table, a heading, and a ref from another version listed as unknown', async () => {
    const { result } = await runOoxmlJobInProcess({ handler: 'docx.selection', buffer: messy, args: { refs: ['t1!A1:B1', 'p:1A2B0001', 'p:p3@00000000'] } });
    assert.deepEqual(result.known, ['t1!A1:B1', 'p:1A2B0001']);
    assert.deepEqual(result.unknown, ['p:p3@00000000']);
    assert.deepEqual(result.roles, { 't1!A1:B1': 'cell', 'p:1A2B0001': 'heading' });
    assert.ok(result.text.includes('in t1!A1 "Region" direct: Arial 10 bold'), result.text);
    assert.ok(result.text.includes('format_table for cells'), result.text);
});

test('styles view: summary first; refs (a range, cells) give one line per paragraph with the styles they use', async () => {
    const { result: summary } = await runOoxmlJobInProcess({ handler: 'docx.inspect', buffer: messy, args: { view: 'styles' } });
    assert.equal(summary.view, 'styles');
    assert.equal(summary.packageHash, undefined);
    const text = summary.text;
    assert.match(text, /^word 17 body paragraphs, 1 tables; sizes pt, lengths cm\npage s1: A4 portrait 21×29\.7, margins l2\.5 t2\.5 r2\.5 b2\.5/);
    assert.match(text, /\n Heading1 ×1: 16 #2E74B5\n/);
    assert.match(text, /\ntables: t1 3×2 no style \+direct borders 15\.9 wide\n/);
    assert.match(text, /\ndirect formatting: 88% of 17 text paragraphs \(font 88%, size 88%, colour 41%, spacing 29%, indent 6%\)/);
    assert.match(text, /\nmost common direct looks: Arial 10 \(6 paragraphs\)/);
    const { result: scoped } = await runOoxmlJobInProcess({ handler: 'docx.inspect', buffer: messy, args: { view: 'styles', refs: ['p:1A2B0002..p:1A2B0003', 't1!B1', 'p:nope'], fields: ['text'] } });
    const lines = scoped.text.split('\n');
    assert.equal(lines.length, 5, scoped.text);
    assert.match(lines[2], /^p:1A2B000C Normal in t1!B1 "Sales" direct: Arial 10 bold$/);
    assert.match(lines[3], /^styles: Normal: /);
    assert.equal(lines[4], 'unknown refs: p:nope');
    assert.equal(scoped.nextCursor, null);
});
