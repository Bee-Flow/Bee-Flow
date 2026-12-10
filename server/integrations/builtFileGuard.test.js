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

test('the Office builders offer a separate file choice when filling a blank starter', () => {
    const { officeFileToolDefinitions } = require('./officeFileDelivery');
    for (const d of officeFileToolDefinitions()) assert.match(d.function.parameters.properties.newFile.description, /blank file/, d.function.name);
});

// ── A new workbook from uploaded workbooks: a dashboard or a combination is built, a rebuild is refused ──

const omzetRows = [['Datum', 'Factuur', 'Klant', 'Bedrag', 'BTW'],
    ['2026-01-15', 'F2026-014', 'Bakkerij De Gouden Korst', 1250.5, 262.61],
    ['2026-01-28', 'F2026-019', 'Garage Van Dijk', 3480.75, 730.96],
    ['2026-02-03', 'F2026-022', 'Bakkerij De Gouden Korst', 845.2, 177.49],
    ['2026-02-19', 'F2026-027', 'Bloemenhuis Hortensia', 1999.0, 419.79],
    ['2026-03-04', 'F2026-031', 'Garage Van Dijk', 2210.35, 464.17],
    ['2026-03-21', 'F2026-036', 'Bloemenhuis Hortensia', 912.4, 191.6]];
const klantRows = [['Klant', 'Plaats'], ['Bakkerij De Gouden Korst', 'Harderwijk'], ['Garage Van Dijk', 'Ermelo'], ['Bloemenhuis Hortensia', 'Putten']];
const kostenRows = [['Datum', 'Bon', 'Leverancier', 'Bedrag', 'BTW'],
    ['2026-01-09', 'K2026-007', 'Groothandel Meelfabriek', 640.2, 134.44],
    ['2026-01-31', 'K2026-009', 'Energie Noord', 455.9, 95.74],
    ['2026-02-17', 'K2026-012', 'Groothandel Meelfabriek', 702.15, 147.45],
    ['2026-03-02', 'K2026-016', 'Energie Noord', 431.8, 90.68],
    ['2026-03-30', 'K2026-019', 'Groothandel Meelfabriek', 1210.65, 254.24]];

/** @param {Array<Array<string | number>>} rows */
const table = (rows) => rows.map((r) => `| ${r.join(' | ')} |`).join('\n');
/** Two uploaded workbooks as the upload reads them (core/documents/documentParser.js): a sheet's name heads its table. */
const OMZET = ['[Spreadsheet: Omzet-Q1.xlsx]', '---', '### Sheet: Omzet', table(omzetRows), '', '### Sheet: Klanten', table(klantRows), '---'].join('\n');
const KOSTEN = ['[Spreadsheet: Kosten-Q1.xlsx]', '---', table(kostenRows), '---'].join('\n');

/** @param {boolean} [both] the second workbook is attached too */
async function workbookChat(both = false) {
    const kit = officeKit();
    const bytes = await F.spreadsheetToolXlsx();
    const uploads = [{ ...kit.upload('Omzet-Q1.xlsx', bytes), extractedText: OMZET }];
    if (both) uploads.push({ ...kit.upload('Kosten-Q1.xlsx', bytes), extractedText: KOSTEN });
    return kit.turn([{ role: 'user', content: 'Maak een dashboard', attachments: uploads }]);
}

test('a rebuild of an uploaded workbook with small changes is refused: office_edit, a chart in it with add_chart', async () => {
    const turn = await workbookChat();
    const changed = omzetRows.map((r, i) => (i === 2 ? [...r.slice(0, 3), 3500, r[4]] : r));
    const out = await builderGuard('create_spreadsheet', { title: 'Omzet Q1', sheets: [{ name: 'Omzet', rows: changed }, { name: 'Klanten', rows: klantRows }] }, turn);
    assert.match(String(out?.error), /^This is the person's own file "Omzet-Q1\.xlsx": change it with office_edit/);
    assert.match(String(out?.error), /a chart in it is office_edit add_chart/);
    assert.match(String(out?.error), /create_spreadsheet/, 'the refusal names the route for a new workbook');
    const renamed = await builderGuard('create_spreadsheet', { title: 'Omzet Q1', sheets: [{ name: 'Data', rows: omzetRows }, { name: 'Klanten', rows: klantRows }] }, turn);
    assert.ok(renamed?.error, 'a sheet renamed is no sheet the file lacks');
});

test('a dashboard from an uploaded workbook is a new workbook: charts, or sheets the file lacks', async () => {
    const turn = await workbookChat();
    const charts = [{ type: 'bar', title: 'Omzet per klant', dataRange: 'Omzet!D2:D4', categoriesRange: 'Omzet!B2:B4' }];
    assert.equal(await builderGuard('create_spreadsheet', { title: 'Dashboard omzet', sheets: [{ name: 'Omzet', rows: omzetRows }, { name: 'Dashboard', charts }] }, turn), null, 'charts');
    const overview = { name: 'Overzicht', rows: [['Totaal', { formula: '=SUM(Omzet!D2:D4)' }]] };
    assert.equal(await builderGuard('create_spreadsheet', { title: 'Analyse', sheets: [{ name: 'Omzet', rows: omzetRows }, { name: 'Klanten', rows: klantRows }, overview] }, turn), null, 'a sheet the file lacks');
});

test('a new workbook that combines two attached workbooks is built; a rebuild of one of them still is not', async () => {
    const turn = await workbookChat(true);
    const combined = { title: 'Omzet en kosten Q1', sheets: [{ name: 'Omzet', rows: omzetRows }, { name: 'Kosten', rows: kostenRows }] };
    assert.equal(await builderGuard('create_spreadsheet', combined, turn), null, 'two files in one workbook');
    const rebuilt = await builderGuard('create_spreadsheet', { title: 'Kosten', sheets: [{ name: 'Kosten', rows: kostenRows.map((r, i) => (i === 1 ? [...r.slice(0, 3), 650, r[4]] : r)) }] }, turn);
    assert.match(String(rebuilt?.error), /^This is the person's own file "Kosten-Q1\.xlsx"/, 'the other upload being there combines nothing');
});
