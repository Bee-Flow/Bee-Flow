// @typecheck
/**
 * A change asked of a PDF is made, not offered (./pdfChangePath.mts). Replay: an area on page 1 of a PDF this chat had
 * made from a designed document was selected with a request to move the logos apart; the model answered that it could
 * not move them in this PDF and asked whether it should make a new version, after reading "PDF: only its properties
 * … not its text or pages". What the model reads about a PDF now states the way to change it and asks for no
 * confirmation, and the guard lets that way through.
 *
 * Run: cd server && node --test core/documents/pdfChangePath.test.js
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { officeKit } = require('../../testUtils/officeToolKit');
const { quotePdf } = require('../../testUtils/pagePictureFixtures.mts');
const { filesManifest } = require('./chatFilesPrompt.mts');
const { rememberVersion, filesOfTurn } = require('./officeFileVersions.mts');
const { resolveFileSelection } = require('../../usecases/ai/directChat/fileSelection.mts');
const { officeToolDefinitions } = require('../../integrations/officeFileToolDefs.mts');
const { createDocumentGuard } = require('../../integrations/builtFileGuard.mts');

const MADE = 'Offerte_groepenkast_vernieuwd.pdf';
/** Wordings that hand the decision back: a limit to confirm, a change only on request. */
const ASKING = ['only its properties', 'not its text or pages', 'only when they ask', 'only on request', 'ask whether', 'ask the person whether', 'ask first', 'shall i', 'would you like', 'wil je'];

/** A chat with the person's PDF and a PDF it made from a designed document (document doc-1). */
async function pdfChat() {
    const kit = officeKit();
    const bytes = (await quotePdf()).bytes;
    const upload = kit.upload('Offerte-groepenkast.pdf', bytes, { type: 'application/pdf' });
    const turn = kit.turn([{ role: 'user', attachments: [upload] }]);
    const key = `users/u1/documents/2_${MADE}`;
    kit.files.set(key, bytes);
    const card = { kind: 'pdf', name: MADE, officeOf: { name: MADE, version: 1, storageKey: key, format: 'pdf', derivedFrom: { name: 'Offerte-groepenkast.pdf', version: 1 }, built: { documentId: 'doc-1', fingerprint: 'f' } } };
    rememberVersion(turn.officeFiles, card, filesOfTurn(turn.chatFiles, turn.officeFiles, 'u1'), 'u1');
    const files = filesOfTurn(turn.chatFiles, turn.officeFiles, 'u1');
    return { kit, turn, files, bytes };
}

const asks = (/** @type {string} */ text) => ASKING.filter((w) => text.toLowerCase().includes(w));

test('replay: the files list, the selection block and office_edit state the way to change a PDF and ask for no confirmation', async () => {
    const { kit, files } = await pdfChat();
    const list = filesManifest(files);
    assert.ok(list.includes(`To change "${MADE}" (its look, text, pictures, where things stand): it was made from document doc-1; document_read it, document_edit, then document_download "pdf": that is its next version (not office_edit, not a new document). Do it when asked, without asking for confirmation first.`), list);
    assert.ok(list.includes('To change a number, date, name or line of "Offerte-groepenkast.pdf": office_edit replace_text {find, replace} first, find exactly as the page shows it (page, or all:true, when it is there more than once): it changes that text in place as the next version, logos, fonts and layout untouched.'), list);
    assert.ok(list.includes('When replace_text is refused, or to change more of some pages (what they say, how they look): make only those pages as a designed document (create_document useHouseStyle:false, document_write), then office_edit replace_pages {pages:[n], source:{documentId}}: the next version of "Offerte-groepenkast.pdf", its other pages untouched, no separate PDF (no document_download of that document). Those pages look as they did (their logos via extract_file_images, colours, fonts, layout); only what was asked changes.'), list);
    assert.ok(list.includes('A new look for all of it: create_document {basedOn: "Offerte-groepenkast.pdf"}, then document_download "pdf".'), list);
    assert.deepEqual(asks(list), []);

    const deps = { readBytes: async () => Buffer.alloc(0), describe: async () => { throw new Error('no'); }, describeCells: async () => { throw new Error('no'); }, describeQuotes: async () => { throw new Error('no'); }, scan: async (/** @type {string} */ text) => ({ text }) };
    const selected = await resolveFileSelection({ name: MADE, version: 1, items: [{ page: 1, area: [0.05, 0.03, 0.9, 0.12] }] }, { chatFiles: files, userId: kit.userId }, deps);
    assert.ok(selected?.block.includes('page:1/area:1 x 0.05 y 0.03 w 0.90 h 0.12'), selected?.block);
    assert.ok(selected?.block.includes(`it was made from document doc-1; document_read it, document_edit, then document_download "pdf"`), selected?.block);
    assert.deepEqual(asks(String(selected?.block)), []);

    const edit = JSON.stringify(officeToolDefinitions(['pdf']));
    assert.ok(edit.includes('PDF: replace_text {find, replace}, replace_pages, insert_pages, delete_pages, move_pages, rotate_pages (files list says how).'), edit);
    assert.deepEqual(asks(edit), []);
});

test('the guard lets the first rebuild of the person\'s PDF through, and sends a rebuild of a PDF made from a document to that document', async () => {
    const kit = officeKit();
    const fresh = kit.turn([{ role: 'user', attachments: [kit.upload('Offerte-groepenkast.pdf', (await quotePdf()).bytes, { type: 'application/pdf' })] }]);
    const none = { made: () => [], basedOnName: async () => null };
    assert.equal(await createDocumentGuard({ name: 'Offerte', docType: 'quote', basedOn: { name: 'Offerte-groepenkast.pdf' } }, fresh, none), null, 'the first change of her PDF');
    const { turn } = await pdfChat();
    const later = await createDocumentGuard({ name: 'Offerte', docType: 'quote', basedOn: { name: 'Offerte-groepenkast.pdf' } }, turn, none);
    assert.match(String(later?.error), /already has its document in this conversation \(documentId doc-1\)\. Change that one/, 'a later change: the document it has');
    const again = await createDocumentGuard({ name: 'Offerte', docType: 'quote', basedOn: { name: MADE } }, turn, none);
    assert.deepEqual(again, { error: `"${MADE}" was made from document doc-1 in this conversation. Change that document (document_read, then document_edit) and deliver it again with document_download "pdf": that is the next version of "${MADE}".`, steer: 'existing_document' });
});
