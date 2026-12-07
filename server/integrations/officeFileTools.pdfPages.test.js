// @typecheck
/**
 * office_edit's page operations on a PDF of the chat, end to end at the tool level (integrations/officeFileTools.mts):
 * a page made as a designed document (rendered at the size of the page it replaces) or taken from another PDF of the
 * chat goes into the file as its next version under the same name, and the version is checked against the version
 * before it on the replaced pages only.
 *
 * Run: cd server && node --test integrations/officeFileTools.pdfPages.test.js
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { PDFDocument, StandardFonts } = require('pdf-lib');
const { officeKit } = require('../testUtils/officeToolKit');

/** A PDF with the given lines on each page. @param {string[][]} pages @param {[number, number]} [size] */
async function textPdf(pages, size = [595, 842]) {
    const doc = await PDFDocument.create();
    const font = await doc.embedFont(StandardFonts.Helvetica);
    for (const lines of pages) {
        const page = doc.addPage(size);
        lines.forEach((line, k) => page.drawText(line, { x: 40, y: size[1] - 60 - k * 20, size: 12, font }));
    }
    return Buffer.from(await doc.save());
}

const pageCount = async (/** @type {Buffer} */ bytes) => (await PDFDocument.load(bytes)).getPageCount();

const REPORT = [['Introduction', 'This report covers the year.'], ['Costs', 'Total 1.250,00 EUR', 'Paid by 1 March 2027'], ['Closing', 'Signed for the board.']];

/**
 * A chat with report.pdf, and a designed document "d1" whose render is recorded.
 * @param {{ scope?: string[], render?: Buffer, warnings?: string[] }} [o]
 */
async function setUp(o = {}) {
    const kit = officeKit();
    const renders = /** @type {Array<{ id: string, size: unknown }>} */ ([]);
    const rendered = o.render || await textPdf([['Costs', 'Total 1.250,00 EUR', 'Paid by 1 March 2027']]);
    kit.deps.pdfSources = {
        getDocument: async (id) => (id === 'd1' ? { id: 'd1', name: 'Costs page', docType: 'document' } : null),
        render: async (doc, _orgId, size) => { renders.push({ id: doc.id, size }); return { bytes: rendered, warnings: o.warnings || [] }; },
        libraryFile: async () => null,
    };
    const upload = kit.upload('report.pdf', await textPdf(REPORT));
    const turn = kit.turn([{ role: 'user', content: 'here', attachments: [upload] }]);
    const scoped = Object.assign(turn, { documentScope: new Set(o.scope || ['d1']) });
    return { kit, turn: scoped, renders, upload };
}

test('replace_pages from a designed document: the next version of the same file, rendered at the page size', async () => {
    const { kit, turn, renders, upload } = await setUp();
    const out = /** @type {any} */ (await kit.edit(turn, { file: { name: 'report.pdf' }, operations: [{ op: 'replace_pages', pages: [2], source: { documentId: 'd1' } }] }));
    assert.equal(out.error, undefined, out.error);
    assert.equal(out.file.name, 'report.pdf');
    assert.equal(out.file.officeOf.version, 2);
    assert.equal(out.madeFrom, 'report.pdf v1');
    assert.deepEqual(renders, [{ id: 'd1', size: { width: 595, height: 842 } }]);
    assert.equal(await pageCount(kit.bytesOf(out.file)), 3);
    assert.equal(out.check.ok, true, JSON.stringify(out.check));
    assert.match(out.check.summary, /report\.pdf version 1, page 2/);
    assert.equal(out.file.check.source, 'report.pdf (version 1)');
    assert.equal(out.file.check.ok, true);
    assert.equal(await pageCount(/** @type {Buffer} */ (kit.files.get(upload.storageKey))), 3, 'the upload stays as it was');
});

test('the check compares the replaced page with the page it replaced, not with the whole file', async () => {
    const { kit, turn } = await setUp({ render: await textPdf([['Costs', 'Total 1.320,00 EUR', 'Paid by 1 March 2027']]) });
    const out = /** @type {any} */ (await kit.edit(turn, { file: { name: 'report.pdf' }, operations: [{ op: 'replace_pages', pages: [2], source: { documentId: 'd1' } }] }));
    assert.equal(out.error, undefined, out.error);
    assert.equal(out.file.check.ok, false);
    assert.equal(out.file.check.counts.changed, 1);
    assert.equal(out.file.check.counts.missing, 0, JSON.stringify(out.file.check));
});

test('in direct chat the dispatch options carry the chat\'s document scope and organisation to the page source', async () => {
    const { buildDispatchOptions } = require('../usecases/ai/directChat/toolExecPayloads');
    const { kit, turn, renders } = await setUp();
    const orgs = /** @type {unknown[]} */ ([]);
    const render = kit.deps.pdfSources.render;
    kit.deps.pdfSources.render = async (doc, orgId, size) => { orgs.push(orgId); return render(doc, orgId, size); };
    const directCtx = /** @type {any} */ ({
        userId: turn.userId, userOrgId: 'org-1', n8nOrgId: 'org-n8n', convId: 'conv-1', req: { session: {} }, incognito: false,
        chatFiles: turn.chatFiles, officeFiles: turn.officeFiles, documentScope: turn.documentScope,
        getActivatedSessionSkillIds: () => [], getCompletedSessionSkillIds: () => [], getRoundsInCurrentStep: () => 0,
    });
    const dispatched = Object.assign(buildDispatchOptions(directCtx, null), { cards: [] });
    const out = /** @type {any} */ (await kit.edit(/** @type {any} */ (dispatched), { file: { name: 'report.pdf' }, operations: [{ op: 'replace_pages', pages: [2], source: { documentId: 'd1' } }] }));
    assert.equal(out.error, undefined, out.error);
    assert.equal(out.file.officeOf.version, 2);
    assert.equal(renders.length, 1);
    assert.deepEqual(orgs, ['org-1'], 'the letterhead of the person\'s organisation');
});

test('a document the chat may not use is refused, naming the operation, and nothing is stored', async () => {
    const { kit, turn, renders } = await setUp({ scope: [] });
    const before = kit.files.size;
    const out = /** @type {any} */ (await kit.edit(turn, { file: { name: 'report.pdf' }, operations: [{ op: 'replace_pages', pages: [2], source: { documentId: 'd1' } }] }));
    assert.match(out.error, /^Operation 1 \(replace_pages\): /);
    assert.equal(out.stored, false);
    assert.equal(renders.length, 0);
    assert.equal(kit.files.size, before);
});

test('a PDF of the chat as the source, by name; a file that is no PDF is refused', async () => {
    const kit = officeKit();
    const report = kit.upload('report.pdf', await textPdf(REPORT));
    const extra = kit.upload('appendix.pdf', await textPdf([['Appendix A'], ['Appendix B']]));
    const turn = kit.turn([{ role: 'user', content: 'here', attachments: [report, extra] }]);
    const out = /** @type {any} */ (await kit.edit(turn, { file: { name: 'report.pdf' }, operations: [{ op: 'insert_pages', after: 3, source: { name: 'appendix.pdf', pages: [2] } }] }));
    assert.equal(out.error, undefined, out.error);
    assert.equal(await pageCount(kit.bytesOf(out.file)), 4);
    assert.equal(out.check, undefined, 'only replaced pages are checked');
    const wrong = /** @type {any} */ (await kit.edit(turn, { file: { name: 'report.pdf' }, operations: [{ op: 'insert_pages', after: 0, source: { name: 'missing.pdf' } }] }));
    assert.match(wrong.error, /^Operation 1 \(insert_pages\): .*missing\.pdf/);
});

test('the layout warnings of the rendered page come with the result, named by the operation', async () => {
    const { kit, turn } = await setUp({ warnings: ['Text runs off the bottom of the page.'] });
    const out = /** @type {any} */ (await kit.edit(turn, { file: { name: 'report.pdf' }, operations: [{ op: 'replace_pages', pages: [2], source: { documentId: 'd1' } }] }));
    assert.equal(out.error, undefined, out.error);
    assert.ok(out.warnings.some((/** @type {any} */ w) => w.detail === 'Operation 1: Text runs off the bottom of the page.'), JSON.stringify(out.warnings));
});

test('with page pictures offered, the answer asks for one look at the new pages', async () => {
    const { kit, turn } = await setUp({ render: await textPdf([['Costs'], ['Total 1.250,00 EUR']]) });
    turn.officeFiles.pagesViewable = () => true;
    const out = /** @type {any} */ (await kit.edit(turn, { file: { name: 'report.pdf' }, operations: [{ op: 'replace_pages', pages: [2], source: { documentId: 'd1' } }] }));
    assert.equal(out.error, undefined, out.error);
    assert.equal(out.look, 'Look once with view_file_pages pages:"2-3", then say in a line what you saw; if it came out worse, take it back with undo_file_change.');
});
