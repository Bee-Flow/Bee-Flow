/**
 * usecases/ai/directChat/fileSelection.mts for Excel, Word and PDF:
 *   - cells ("Sales!A2:C3") are described by the 'xlsx.selection' job when the build has it, else by a
 *     minimal block with the cells' values read from the latest version (the SELECTION SEAM);
 *   - text selected on a Word file's pages is mapped to its paragraphs in the LATEST version; a quote
 *     that matches nothing stays as text on its page; the paragraph block comes from 'docx.selection'
 *     when the build has it, else from the paragraphs' own text;
 *   - a PDF's quotes and areas go to the model as they are, through the Privacy Shield scan;
 *   - the stored row keeps refs and roles, never the selected text.
 *
 * Run: cd server && node --test usecases/ai/directChat/fileSelection.formats.test.js
 */
'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { resolveFileSelection } = require('./fileSelection.mts');
const { selectionStub } = require('./fileSelectionText.mts');
const { selectionDeps } = require('./fileSelection.testkit.js');
const { runOoxmlJobInProcess } = require('../../../core/documents/ooxml/worker.mts');
const X = require('../../../testUtils/ooxmlXlsxFixtures');

const USER = 'ann';
const file = (name, format, key, version = 1) => ({ name, kind: 'document', state: 'readable', storageKey: key, format, version });
const ctx = (files) => ({ chatFiles: files, userId: USER });

/** One build of the document: ordinal paragraph ids carry the package hash, so every read sees the same bytes. */
let word = null;
function wordDoc() {
    word ??= buildWordDoc();
    return word;
}

async function buildWordDoc() {
    const d = require('docx');
    const doc = new d.Document({ sections: [{ children: [
        new d.Paragraph({ heading: d.HeadingLevel.HEADING_1, children: [new d.TextRun('Offer')] }),
        new d.Paragraph('Payment within 30 days of the invoice date.'),
        new d.Paragraph('Delivery in week 12.'),
    ] }] });
    return d.Packer.toBuffer(doc);
}

test('Excel without an xlsx.selection job: each range with its values, from the latest version', async () => {
    const files = [file('Book.xlsx', 'xlsx', 'users/ann/uploads/Book.xlsx'), file('Book.xlsx', 'xlsx', 'users/ann/documents/2_Book.xlsx', 2)];
    const d = selectionDeps(() => X.exceljsWorkbookXlsx(), { hasJob: () => false });
    const out = await resolveFileSelection({ name: 'Book.xlsx', version: 2, items: ['Sales!A2:C3', 'Nope!A1'] }, ctx(files), d);
    assert.deepEqual(d.calls.read, [['users/ann/documents/2_Book.xlsx', USER]]);
    assert.ok(out.block.includes('Selection (Book.xlsx v2 = latest; cells):'), out.block);
    assert.ok(out.block.includes('Sales!A2:C3: A2 "Pens"'), out.block);
    assert.ok(out.block.includes('C3 2'), out.block);
    assert.ok(out.block.includes('Not in v2, left out: Nope!A1.'));
    assert.deepEqual(out.stored, { name: 'Book.xlsx', version: 2, items: ['Sales!A2:C3'], roles: { 'Sales!A2:C3': 'cells' }, stub: '[Selection: Book.xlsx v2, 1 item on Sales]' });
});

test('Excel with an xlsx.selection job in the build: that job\'s block is used', async () => {
    const files = [file('Book.xlsx', 'xlsx', 'users/ann/uploads/Book.xlsx')];
    const asked = [];
    const runJob = async (request) => {
        if (request.handler !== 'xlsx.selection') return runOoxmlJobInProcess(request);
        asked.push(request.args);
        return { result: { text: 'Selection (full): Sales!A2:C3', known: ['Sales!A2:C3'], unknown: [], roles: { 'Sales!A2:C3': 'range' } } };
    };
    const out = await resolveFileSelection({ name: 'Book.xlsx', version: 1, items: ['Sales!A2:C3'] }, ctx(files),
        selectionDeps(() => X.exceljsWorkbookXlsx(), { hasJob: (n) => n === 'xlsx.selection', runJob }));
    assert.deepEqual(asked, [{ refs: ['Sales!A2:C3'], file: 'Book.xlsx v1 = latest' }]);
    assert.ok(out.block.endsWith('Selection (full): Sales!A2:C3'));
});

test('Word: a quote maps to its paragraph in the latest version; one that matches nothing stays as text on its page', async () => {
    const files = [file('Offer.docx', 'docx', 'users/ann/uploads/Offer.docx'), file('Offer.docx', 'docx', 'users/ann/documents/3_Offer.docx', 3)];
    const d = selectionDeps(() => wordDoc(), { hasJob: () => false });
    const out = await resolveFileSelection({
        name: 'Offer.docx', version: 3, pageCount: 1,
        items: [{ page: 1, quote: 'Payment within 30\ndays' }, { page: 1, quote: 'Text that is not there' }],
    }, ctx(files), d);
    assert.deepEqual(d.calls.read, [['users/ann/documents/3_Offer.docx', USER]]);
    const [paragraph, loose] = out.stored.items;
    assert.ok(paragraph.startsWith('p:'));
    assert.equal(loose, 'page:1/quote:2');
    assert.deepEqual(out.stored.roles, { [paragraph]: 'paragraph', 'page:1/quote:2': 'quote' });
    assert.ok(out.block.includes(`${paragraph} "Payment within 30 days of the invoice date."`), out.block);
    assert.ok(out.block.includes('Page 1, no paragraph found; the selected text: "Text that is not there"'));
    assert.ok(!JSON.stringify(out.stored).includes('Payment'), 'the stored row keeps no text');
});

test('Word: a paragraph ref a resent message kept is checked against the latest version; docx.selection is used when there', async () => {
    const files = [file('Offer.docx', 'docx', 'users/ann/uploads/Offer.docx')];
    const first = await resolveFileSelection({ name: 'Offer.docx', version: 1, items: [{ page: 1, quote: 'Delivery in week 12' }] }, ctx(files), selectionDeps(() => wordDoc(), { hasJob: () => false }));
    const ref = first.stored.items[0];
    const runJob = async (request) => (request.handler === 'docx.selection'
        ? { result: { text: `Selection (full): ${request.args.refs.join(',')}`, known: request.args.refs, unknown: [], roles: {} } }
        : runOoxmlJobInProcess(request));
    const again = await resolveFileSelection({ name: 'Offer.docx', version: 1, items: [ref, 'p:gone'] }, ctx(files),
        selectionDeps(() => wordDoc(), { hasJob: (n) => n === 'docx.selection', runJob }));
    assert.deepEqual(again.stored.items, [ref]);
    assert.ok(again.block.includes('Not in v1, left out: p:gone.'));
    assert.ok(again.block.includes(`Selection (full): ${ref}`));
});

test('PDF: quotes and areas as they are, through the Privacy Shield scan; no bytes read', async () => {
    const files = [{ name: 'Offer.pdf', kind: 'pdf', state: 'readable', storageKey: 'users/ann/uploads/Offer.pdf', format: 'pdf' }];
    const d = selectionDeps(() => { throw new Error('not read'); }, { scan: async (text) => ({ text: text.replace('1.975,30', '[amount_1]') }) });
    const out = await resolveFileSelection({
        name: 'Offer.pdf', version: 1,
        items: [{ page: 2, quote: 'Totaal € 1.975,30' }, { page: 1, area: [0.1, 0.2, 0.35, 0.1] }],
    }, ctx(files), d);
    assert.deepEqual(d.calls.read, []);
    assert.equal(d.calls.scanned[0][1], 'Offer.pdf');
    assert.ok(out.block.includes('page:2/quote:1 "Totaal € [amount_1]"'), out.block);
    assert.ok(out.block.includes('page:1/area:2 x 0.10 y 0.20 w 0.35 h 0.10'));
    assert.ok(out.block.includes('area = fractions of the page from its top left'));
    assert.deepEqual(out.stored.roles, { 'page:2/quote:1': 'quote', 'page:1/area:2': 'area' });
    assert.equal(out.stored.stub, '[Selection: Offer.pdf v1, 2 items on pages 1–2]');
});

test('stubs: paragraphs are counted as such, sheets are named, pages and slides spanned', () => {
    assert.equal(selectionStub('Offer.docx', 2, ['p:1', 'p:2'], { 'p:1': 'paragraph', 'p:2': 'paragraph' }), '[Selection: Offer.docx v2, 2 paragraphs]');
    assert.equal(selectionStub('Book.xlsx', 1, ["'Q1 2026'!A1", 'Data!B2:D9']), '[Selection: Book.xlsx v1, 2 items on Q1 2026, Data]');
    assert.equal(selectionStub('Deck.pptx', 3, ['s2/2', 's4/7']), '[Selection: Deck.pptx v3, 2 items on slides 2–4]');
});
