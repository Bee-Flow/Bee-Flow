// @typecheck
/**
 * The person's own files and the file builders (integrations/builtFileGuard.mts):
 *   - replay of a tidy-up request: the model built a new Word document holding the person's uploaded letter → the
 *     build is refused, naming the file and office_edit, also when the call says `newFile: true` ("keep my original":
 *     the upload stays version 1, a separate copy is office_edit with saveAs);
 *   - create_document from the person's Word file is refused the same way; from a PDF it is allowed once, and a second
 *     document from the same PDF is refused naming the document it already has;
 *   - one resolver for "a file of this conversation": an upload, a version, a file the chat built and a delivered PDF
 *     open by their card name in office_inspect, office_edit, view_file_pages / extract_file_images and show_file,
 *     also right after they were made in the same turn; a name that matches nothing lists the names there are.
 *
 * Run: cd server && node --test integrations/builtFileGuard.test.js
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const F = require('../testUtils/ooxmlFixtures');
const { officeKit } = require('../testUtils/officeToolKit');
const { quotePdf } = require('../testUtils/pagePictureFixtures.mts');
const { builderGuard, createDocumentGuard, registerBuiltFile, keyOfProxyUrl } = require('./builtFileGuard.mts');
const { pictureFileFor } = require('../core/documents/pagePictures/fileSource.mts');
const { executeShowFile } = require('./showFileTool.mts');
const { rememberVersion, filesOfTurn } = require('../core/documents/officeFileVersions.mts');

/** The text of a messy letter as the upload was read, with its facts. */
const LETTER = [
    'Voltaris Installatietechniek B.V.', 'Industrieweg 14, 3846 AB Harderwijk', 'Telefoon 0341-555 123',
    'Harderwijk, 24 november 2026', 'Bakkerij De Gouden Korst', 't.a.v. mevrouw M. Hoekstra', 'Kerkstraat 27', '3841 CD Harderwijk',
    'Betreft: offerte 2026-0412', 'Geachte mevrouw Hoekstra,', 'Hierbij ontvangt u onze offerte van € 2.186,95 inclusief btw.',
    'Wij plannen de werkzaamheden op maandag 7 december 2026.', 'Met vriendelijke groet,', 'Jeroen van der Linden',
].join('\n');

async function letterChat() {
    const kit = officeKit();
    const upload = { ...kit.upload('Brief-rommelig.docx', await F.richDocx()), extractedText: LETTER };
    const turn = kit.turn([{ role: 'user', content: 'Maak deze brief netjes', attachments: [upload] }]);
    return { kit, turn };
}

test('replay: "maak deze brief netjes" built as a new Word document → refused, naming her file and office_edit (G1)', async () => {
    const { turn } = await letterChat();
    const markdown = `# Brief\n\n${LETTER.split('\n').join('\n\n')}`;
    const out = await builderGuard('create_word_document', { title: 'Brief Hoekstra netjes', fileName: 'Brief-Hoekstra-netjes', markdown }, turn);
    assert.deepEqual(out, { error: 'This is the person\'s own file "Brief-rommelig.docx": change it with office_edit (formatting included), so they keep their file. Its upload always stays as version 1; for a separate copy add saveAs.' });
    // "Maak netjes, origineel bewaren": the model passed newFile:true and rebuilt the letter. Still the person's own file.
    assert.deepEqual(await builderGuard('create_word_document', { title: 'Brief netjes', fileName: 'Brief-netjes', markdown, newFile: true }, turn), out);
    assert.equal(await builderGuard('create_word_document', { title: 'Notitie', markdown: 'Bel mevrouw Hoekstra terug over de planning.' }, turn), null, 'a new text that only names her');
    assert.equal(await builderGuard('create_spreadsheet', { title: 'x', sheets: [{ rows: [[LETTER]] }] }, turn), null, 'another kind of file');
});

test('create_document: from her Word file refused; from a PDF once, a second one names the document it has (G1, G8)', async () => {
    const { kit, turn } = await letterChat();
    const none = { made: () => [], basedOnName: async () => null };
    const word = await createDocumentGuard({ name: 'Brief', docType: 'letter', basedOn: { name: 'Brief-rommelig.docx' } }, turn, none);
    assert.match(String(word?.error), /This is the person's own file "Brief-rommelig\.docx": change it with office_edit/);
    assert.equal(word?.steer, 'own_file', 'a refusal that steers the model, no failed step for the person');

    const pdf = kit.upload('Offerte-groepenkast.pdf', (await quotePdf()).bytes);
    const quoteTurn = kit.turn([{ role: 'user', attachments: [pdf] }]);
    const args = { name: 'Offerte', docType: 'quote', basedOn: { name: 'Offerte-groepenkast.pdf' } };
    assert.equal(await createDocumentGuard(args, quoteTurn, none), null);
    const made = { made: () => [{ id: 'doc-1', name: 'Offerte', tool: 'create_document' }], basedOnName: async () => 'Offerte-groepenkast.pdf' };
    const second = await createDocumentGuard(args, quoteTurn, made);
    assert.match(String(second?.error), /^"Offerte-groepenkast\.pdf" already has its document in this conversation \(documentId doc-1\)\. Change that one/);
    assert.equal(second?.steer, 'existing_document');
    assert.equal(await createDocumentGuard({ ...args, newFile: true }, quoteTurn, made), null);
});

/** A chat holding an upload, a version of it, a file the chat built and a PDF it delivered, all made in this turn. */
async function everyOrigin() {
    const kit = officeKit();
    const upload = kit.upload('Brief.docx', await F.richDocx());
    const turn = kit.turn([{ role: 'user', attachments: [upload] }]);
    const edited = /** @type {any} */ (await kit.edit(turn, { file: { name: 'Brief.docx' }, saveAs: 'Brief-netjes.docx', operations: [{ op: 'replace_text', find: 'Introduction', replace: 'Start' }] }));
    assert.equal(edited.error, undefined, edited.error);
    const builtKey = 'users/u1/documents/1_Plan.docx';
    kit.files.set(builtKey, await F.richDocx());
    const built = registerBuiltFile({ success: true, file: { kind: 'word', name: 'Plan.docx', url: `/api/storage/file/${builtKey}`, source: 'create_word_document' } }, 'create_word_document', turn);
    const pdfKey = 'users/u1/documents/2_Offerte (nieuwe opmaak).pdf';
    kit.files.set(pdfKey, (await quotePdf()).bytes);
    const card = { kind: 'pdf', name: 'Offerte (nieuwe opmaak).pdf', officeOf: { name: 'Offerte (nieuwe opmaak).pdf', version: 1, storageKey: pdfKey, format: 'pdf', built: { documentId: 'd1', fingerprint: 'f' } } };
    rememberVersion(turn.officeFiles, card, filesOfTurn(turn.chatFiles, turn.officeFiles, 'u1'), 'u1');
    return { kit, turn, built };
}

const ORIGINS = [['an upload', 'Brief.docx'], ['a version', 'Brief-netjes.docx'], ['a file the chat built', 'Plan.docx'], ['a delivered PDF', 'Offerte (nieuwe opmaak).pdf']];

for (const [origin, name] of ORIGINS) {
    test(`${origin} opens by its card name in every file tool, in the turn it was made (G2)`, async () => {
        const { kit, turn } = await everyOrigin();
        const inspect = /** @type {any} */ (await kit.inspect(turn, { file: { name }, view: 'overview' }));
        assert.equal(inspect.error, undefined, `office_inspect: ${inspect.error}`);
        const op = name.endsWith('.pdf') ? { op: 'set_properties', title: 'Offerte' } : { op: 'replace_text', find: 'Closing paragraph', replace: 'Slot' };
        const edit = /** @type {any} */ (await kit.edit(turn, { file: { name }, operations: [op] }));
        assert.equal(edit.error, undefined, `office_edit: ${edit.error}`);
        const pictures = /** @type {any} */ (pictureFileFor({ name }, turn));
        assert.equal(pictures.error, undefined, `view_file_pages / extract_file_images: ${pictures.error}`);
        const shown = /** @type {any} */ (executeShowFile({ file: { name } }, turn, kit.storage));
        assert.equal(shown.error, undefined, `show_file: ${shown.error}`);
    });
}

test('a built file carries officeOf with its own key; a name that matches nothing lists the names there are', async () => {
    const { kit, turn, built } = await everyOrigin();
    assert.deepEqual(/** @type {any} */ (built).file.officeOf, { name: 'Plan.docx', version: 1, storageKey: 'users/u1/documents/1_Plan.docx', format: 'docx' });
    assert.equal(keyOfProxyUrl('/api/storage/file/users/u1/documents/2_Offerte%20(nieuwe%20opmaak).pdf'), 'users/u1/documents/2_Offerte (nieuwe opmaak).pdf');
    const missing = /** @type {any} */ (await kit.inspect(turn, { file: { name: 'Brief-Hoekstra-netjes.docx' }, view: 'overview' }));
    assert.equal(missing.error, 'There is no file called "Brief-Hoekstra-netjes.docx" in this conversation that can be opened here. The files are: "Brief.docx", "Brief-netjes.docx", "Plan.docx", "Offerte (nieuwe opmaak).pdf".');
    const other = registerBuiltFile({ file: { name: 'X.docx', url: '/api/storage/file/users/someone/documents/x.docx' } }, 'create_word_document', turn);
    assert.equal(/** @type {any} */ (other).file.officeOf, undefined, 'another person\'s key is never a file of this chat');
});

test('the Office builders offer no newFile flag; create_document keeps its own', () => {
    const { officeFileToolDefinitions } = require('./officeFileDelivery');
    for (const d of officeFileToolDefinitions()) assert.equal('newFile' in d.function.parameters.properties, false, d.function.name);
});
