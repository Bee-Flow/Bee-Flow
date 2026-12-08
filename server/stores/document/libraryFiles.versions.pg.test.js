'use strict';

/**
 * Who may read and change a library file, and how its versions grow: the document's own rules (owner, sharing,
 * project roles, another organisation), one version line for everyone who may edit, a reader refused (the chat keeps
 * a copy then), the same turn's change stored under one number, an undo, a restore, the version cap; and the library
 * list: files only on request, their titles, a sealed name found by search, the family chips, hidden copies.
 *
 * Run: cd server && node --test stores/document/libraryFiles.versions.pg.test.js
 */

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { useLibraryFileKit } = require('../../testUtils/libraryFile.testkit');

const kit = useLibraryFileKit();
const V2 = Buffer.from('PK version two');
const V3 = Buffer.from('PK version three');
const edit = (bytes, conversationId = 'c1', extra = {}) => ({ bytes, format: 'docx', meta: { by: 'edit', conversationId }, maxVersions: 20, ...extra });

test('read and write follow the document: owner, shared for editing or viewing, project roles, another organisation', async () => {
    const doc = await kit.addFile();
    assert.equal(await kit.files.getFile(doc.id, 'ben'), null, 'private: a colleague does not see it');
    assert.equal(await kit.files.getFile(doc.id, 'eve'), null);
    await require('../lib/documentSharing').setSharing('document', doc.id, 'ann', { audience: 'organisation', access: 'view' });
    const view = await kit.files.getFile(doc.id, 'ben');
    assert.equal(view.canEdit, false);
    assert.equal((await kit.files.addVersion(doc.id, 'ben', edit(V2))).status, 'read_only', 'a reader makes no version');
    assert.equal((await kit.files.addVersion(doc.id, 'eve', edit(V2))).status, 'not_found', 'another organisation does not even see it');
    await require('../lib/documentSharing').setSharing('document', doc.id, 'ann', { audience: 'organisation', access: 'edit' });
    assert.equal((await kit.files.getFile(doc.id, 'ben')).canEdit, true);
    const out = await kit.files.addVersion(doc.id, 'ben', edit(V2));
    assert.deepEqual([out.status, out.version], ['written', 2], 'an editor writes the next version of the same file');
    assert.equal((await kit.files.getFile(doc.id, 'ann')).document.file.version, 2, 'the owner sees it');

    const filed = await kit.addFile();
    await kit.store.setDocumentProject(filed.id, 'ann', 'p1');
    assert.equal((await kit.files.addVersion(filed.id, 'cas', edit(V2))).status, 'read_only', 'a project viewer reads only');
    assert.equal((await kit.files.addVersion(filed.id, 'ben', edit(V2))).status, 'written', 'a project editor writes');
    assert.equal(await kit.files.readVersion(filed.id, 'eve'), null);
});

test('one turn, one version; an undo takes this person\'s version back; identical bytes make none; restore adds one', async () => {
    const doc = await kit.addFile();
    const first = await kit.files.addVersion(doc.id, 'ann', edit(V2));
    const again = await kit.files.addVersion(doc.id, 'ann', edit(V3, 'c1', { replace: { version: first.version, conversationId: 'c1' } }));
    assert.deepEqual([again.status, again.version], ['replaced', 2], 'stored again under the same number');
    assert.notEqual(again.storageKey, first.storageKey);
    assert.equal(kit.storage.objects.get(first.storageKey), undefined, 'the replaced bytes are gone');
    const other = await kit.files.addVersion(doc.id, 'ann', edit(V2, 'c2', { replace: { version: 2, conversationId: 'c1' } }));
    assert.deepEqual([other.status, other.version], ['written', 3], 'another conversation never replaces');
    assert.equal(await kit.files.dropVersion(doc.id, 'ann', { version: 3, conversationId: 'c1' }), null, 'only the conversation that made it takes it back');
    assert.equal(await kit.files.dropVersion(doc.id, 'ann', { version: 3, conversationId: 'c2' }), 2);
    assert.equal((await kit.files.addVersion(doc.id, 'ann', edit(V3))).status, 'unchanged', 'the same bytes as the newest');
    const restored = await kit.files.restoreFileVersion(doc.id, 'ann', 1, 20);
    assert.deepEqual([restored.status, restored.version], ['written', 3]);
    const view = await kit.files.getFile(doc.id, 'ann');
    assert.deepEqual(view.versions.map((v) => [v.version, v.by, v.from]), [[1, 'upload', null], [2, 'edit', null], [3, 'restore', 1]]);
    assert.equal(kit.sha((await kit.files.readVersion(doc.id, 'ann')).bytes), kit.sha(Buffer.from('PK word bytes v1')));
});

test('the version cap of the chat applies, and an archived file takes no version', async () => {
    const doc = await kit.addFile();
    await kit.files.addVersion(doc.id, 'ann', edit(V2, 'c1', { maxVersions: 1 }));
    await assert.rejects(kit.files.addVersion(doc.id, 'ann', edit(V3, 'c1', { maxVersions: 1 })), (e) => e.errorClass === 'too_many_versions');
    await kit.store.deleteDocument(doc.id, { userId: 'ann' });
    await assert.rejects(kit.files.addVersion(doc.id, 'ann', edit(V3)), (e) => e.errorClass === 'file_archived');
});

test('a rename through the document PATCH changes the title only; a body is refused', async () => {
    kit.setTier('managed');
    const doc = await kit.addFile();
    const renamed = await kit.store.updateDocument(doc.id, 'ann', { name: 'Offerte nieuw.docx' });
    assert.equal(renamed.name, 'Offerte nieuw.docx');
    assert.equal((await kit.rows(doc.id)).document.name, '', 'sealed: still no title in the name column');
    assert.equal((await kit.store.getDocument(doc.id, 'ann')).name, 'Offerte nieuw.docx');
    await assert.rejects(kit.store.updateDocument(doc.id, 'ann', { bodyHtml: '<p>x</p>' }), (e) => e.errorClass === 'file_fixed');
    await assert.rejects(kit.store.createDocument({ userId: 'ann', name: 'x', docType: 'file' }), (e) => e.errorClass === 'document_type_fixed');
});

test('a rename keeps the file\'s extension: a name typed without it gets it back', async () => {
    const doc = await kit.addFile();
    assert.equal((await kit.store.updateDocument(doc.id, 'ann', { name: 'Memo vakantieregel 2027' })).name, 'Memo vakantieregel 2027.docx');
    assert.equal((await kit.store.getDocument(doc.id, 'ann')).name, 'Memo vakantieregel 2027.docx');
    assert.equal((await kit.store.updateDocument(doc.id, 'ann', { name: 'Memo.DOCX' })).name, 'Memo.DOCX', 'an extension in another case is kept as typed');
    const picture = await kit.addFile({ title: 'logo.jpg', versions: [kit.version(Buffer.from('\xff\xd8\xff jpeg'), 'jpeg')] });
    assert.equal((await kit.store.updateDocument(picture.id, 'ann', { name: 'Logo klein.jpeg' })).name, 'Logo klein.jpeg');
    assert.equal((await kit.store.updateDocument(picture.id, 'ann', { name: 'Logo groot' })).name, 'Logo groot.jpg');
});

test('the library list: files on request with their titles, sealed names found, family chips, hidden copies left out', async () => {
    kit.setTier('managed');
    const word = await kit.addFile({ title: 'Begroting bakkerij.docx' });
    const sheet = await kit.addFile({ title: 'Cijfers.xlsx', versions: [kit.version(Buffer.from('PK xl'), 'xlsx')] });
    const page = await kit.store.createDocument({ userId: 'ann', name: 'Notitie', docType: 'page', bodyHtml: '<p>x</p>' });
    const hidden = await kit.store.createDocument({ userId: 'ann', name: 'Deck copy', docType: 'presentation', bodyHtml: '# a' });
    await kit.pg.query("UPDATE studio_documents SET hidden_from_list = true, copy_of = 'conversation:c9' WHERE id = $1", [hidden.id]);
    await kit.pg.query("UPDATE studio_documents SET copy_of = $2 WHERE id = $1", [page.id, `file:${word.id}`]);

    const plain = (await kit.store.listDocumentsPage('ann', {})).documents.map((d) => d.id);
    assert.ok(!plain.includes(word.id), 'an existing caller gets no files');
    assert.ok(!plain.includes(hidden.id), 'a hidden copy is in no list');
    const all = await kit.store.listDocumentsPage('ann', { includeFiles: true });
    const row = all.documents.find((d) => d.id === word.id);
    assert.equal(row.name, 'Begroting bakkerij.docx');
    assert.deepEqual([row.file.format, row.file.family, row.file.version], ['docx', 'word', 1]);
    assert.equal(all.documents.find((d) => d.id === page.id).copyOf, `file:${word.id}`);
    assert.deepEqual(row.file.origin, { kind: 'upload' }, 'a row says where its file came from');
    const found = await kit.store.listDocumentsPage('ann', { includeFiles: true, query: 'BAKKERIJ' });
    assert.deepEqual(found.documents.map((d) => d.id), [word.id], 'a sealed name is found by opening it');
    const mine = new Set([word.id, sheet.id, page.id, hidden.id]);
    const ofFamily = async (family) => (await kit.store.listDocumentsPage('ann', { includeFiles: true, family })).documents.map((d) => d.id).filter((id) => mine.has(id)).sort();
    assert.deepEqual(await ofFamily('word'), [word.id, page.id].sort(), 'Word: the file and the Bee Flow text');
    assert.deepEqual(await ofFamily('excel'), [sheet.id]);
    assert.deepEqual(await ofFamily('powerpoint'), [], 'the hidden deck copy stays out');
    assert.equal((await kit.store.listDocumentsPage('ben', { includeFiles: true, query: 'bakkerij' })).documents.length, 0, 'never somebody else\'s');
});

test('the analysis copy of an uploaded workbook is a hidden chat copy; a listed or another kind of copy is not', async () => {
    const make = async (name) => kit.store.createDocument({ userId: 'ann', name, docType: 'page', bodyHtml: '<p>x</p>' });
    const [analysis, listed, drive] = [await make('Omzet'), await make('Notitie'), await make('Drive copy')];
    await kit.files.markCopy(analysis.id, 'ann', 'conversation', { hidden: true });
    await kit.files.markCopy(listed.id, 'ann', 'conversation');
    await kit.files.markCopy(drive.id, 'ann', 'drive:dc_1', { hidden: true });
    assert.equal(await kit.files.isHiddenChatCopy(analysis.id, 'ann'), true);
    assert.equal(await kit.files.isHiddenChatCopy(analysis.id, 'ben'), false, 'only for its owner');
    assert.equal(await kit.files.isHiddenChatCopy(listed.id, 'ann'), false, 'shown in the list');
    assert.equal(await kit.files.isHiddenChatCopy(drive.id, 'ann'), false, 'a drive\'s working copy');
});

test('a name search over sealed files says when it could not open every name (the search window was cut)', async () => {
    kit.setTier('managed');
    const before = process.env.DOCUMENTS_FILE_SEARCH_WINDOW;
    process.env.DOCUMENTS_FILE_SEARCH_WINDOW = '1';
    try {
        await kit.addFile({ title: 'Oud jaarverslag.docx' });
        await kit.addFile({ title: 'Nieuw plan.docx' });
        const cut = await kit.store.listDocumentsPage('ann', { includeFiles: true, query: 'jaarverslag' });
        assert.equal(cut.searchCut, true, 'only the newest name was opened: older ones were not searched');
        process.env.DOCUMENTS_FILE_SEARCH_WINDOW = '0';
        const whole = await kit.store.listDocumentsPage('ann', { includeFiles: true, query: 'jaarverslag' });
        assert.equal(whole.searchCut, false);
        assert.equal(whole.documents.some((d) => d.name === 'Oud jaarverslag.docx'), true);
    } finally {
        if (before === undefined) delete process.env.DOCUMENTS_FILE_SEARCH_WINDOW; else process.env.DOCUMENTS_FILE_SEARCH_WINDOW = before;
    }
});

test('a new empty file is in the list at once; untouched: its chat has no message of its person', async () => {
    await kit.pg.query('CREATE TABLE IF NOT EXISTS conversation_messages (id TEXT PRIMARY KEY, conversation_id TEXT, role TEXT)');
    const blank = await kit.addFile({ title: 'Naamloos document.docx' });
    const talked = await kit.addFile({ title: 'Naamloos document 2.docx' });
    await kit.files.holdBlank(blank.id, 'ann', 'c-blank');
    await kit.files.holdBlank(talked.id, 'ann', 'c-talked');
    await kit.pg.query("INSERT INTO conversation_messages VALUES ('m-user', 'c-talked', 'user')");
    const listed = async () => (await kit.store.listDocumentsPage('ann', { includeFiles: true })).documents.map((d) => d.id);
    assert.ok((await listed()).includes(blank.id), 'a new empty file is in Documents at once, as the chat says');
    assert.deepEqual(await kit.files.untouchedBlanks('ann'), [{ documentId: blank.id, conversationId: 'c-blank' }], 'the chat of the other one has a message');
    assert.deepEqual(await kit.files.untouchedBlanks('ben'), []);
    await kit.files.addVersion(talked.id, 'ann', edit(V2));
    assert.ok((await listed()).includes(talked.id), 'and stays there after its first change');
    assert.equal(await kit.files.archiveBlank(talked.id, 'ann'), false, 'a changed file is no longer an empty one');
    assert.equal(await kit.files.archiveBlank(blank.id, 'ben'), false, 'never somebody else\'s');
    assert.equal(await kit.files.archiveBlank(blank.id, 'ann'), true);
});

test('the first change of a new empty file names it after what Bee called it; a later change or another file keeps its name', async () => {
    kit.setTier('managed');
    const blank = await kit.addFile({ title: 'Naamloos document.docx' });
    await kit.files.holdBlank(blank.id, 'ann', 'c-new');
    const named = (name, bytes) => edit(bytes, 'c-new', { meta: { by: 'edit', conversationId: 'c-new', name } });
    await kit.files.addVersion(blank.id, 'ann', named('Memo vakantieregel 2027', V2));
    assert.equal((await kit.store.getDocument(blank.id, 'ann')).name, 'Memo vakantieregel 2027.docx', 'named after its content, with its extension');
    await kit.files.addVersion(blank.id, 'ann', named('Iets anders.docx', V3));
    assert.equal((await kit.store.getDocument(blank.id, 'ann')).name, 'Memo vakantieregel 2027.docx', 'a later change keeps the name');
    const kept = await kit.addFile({ title: 'Offerte.docx' });
    await kit.files.addVersion(kept.id, 'ann', edit(V2, 'c2', { meta: { by: 'edit', conversationId: 'c2', name: 'Offerte v2.docx' } }));
    assert.equal((await kit.store.getDocument(kept.id, 'ann')).name, 'Offerte.docx', 'a file that was not new keeps its name');
    const same = await kit.addFile({ title: 'Naamloos rekenblad.docx' });
    await kit.files.holdBlank(same.id, 'ann', 'c-same');
    await kit.files.addVersion(same.id, 'ann', edit(V2, 'c-same', { meta: { by: 'edit', conversationId: 'c-same', name: 'Naamloos rekenblad.docx' } }));
    assert.equal((await kit.store.getDocument(same.id, 'ann')).name, 'Naamloos rekenblad.docx', 'no name given: it stays as it was');
});

test('a new empty file the person moved, shared or opened in another chat is theirs: leaving its chat no longer removes it', async () => {
    await kit.pg.query('CREATE TABLE IF NOT EXISTS conversation_messages (id TEXT PRIMARY KEY, conversation_id TEXT, role TEXT)');
    const blankOf = async (title, chat) => { const d = await kit.addFile({ title }); await kit.files.holdBlank(d.id, 'ann', chat); return d; };
    const left = await blankOf('Leeg 1.docx', 'c-left');
    const moved = await blankOf('Leeg 2.docx', 'c-moved');
    const shared = await blankOf('Leeg 3.docx', 'c-shared');
    const opened = await blankOf('Leeg 4.docx', 'c-opened');
    const folder = await kit.store.createFolder('ann', 'Memo\'s');
    await kit.store.fileDocument(moved.id, 'ann', { folderId: folder.id });
    await require('../lib/documentSharing').setSharing('document', shared.id, 'ann', { audience: 'organisation', access: 'view' });
    await kit.files.keepBlank(opened.id, 'ann');
    const untouched = (await kit.files.untouchedBlanks('ann')).map((b) => b.documentId);
    assert.ok(untouched.includes(left.id), 'one nobody touched still goes');
    for (const kept of [moved, shared, opened]) {
        assert.ok(!untouched.includes(kept.id), kept.title);
        assert.equal(await kit.files.archiveBlank(kept.id, 'ann'), false, kept.title);
    }
});

/** Every row of ann's list sorted by name, page by page. */
async function namePages(size, extra = {}) {
    const rows = [];
    let total = 0;
    let cut = false;
    for (let offset = 0; offset === 0 || offset < total; offset += size) {
        const page = await kit.store.listDocumentsPage('ann', { includeFiles: true, sort: 'name', kind: 'document', limit: size, offset, ...extra });
        total = page.total;
        cut = cut || page.sortCut === true;
        rows.push(...page.documents);
        if (!page.documents.length) break;
    }
    return { rows, total, cut };
}

test('sorted by name, a sealed file sorts by its own name among the others, on every page', async () => {
    kit.setTier('managed');
    const zeta = await kit.addFile({ title: 'Zeta offerte.docx' });
    const alpha = await kit.addFile({ title: 'Alpha begroting.docx' });
    const page = await kit.store.createDocument({ userId: 'ann', name: 'Middel notitie', docType: 'page', bodyHtml: '<p>x</p>' });
    const mine = new Set([zeta.id, alpha.id, page.id]);
    const first = await kit.store.listDocumentsPage('ann', { includeFiles: true, sort: 'name', kind: 'document', limit: 200 });
    assert.deepEqual(first.documents.filter((d) => mine.has(d.id)).map((d) => d.name), ['Alpha begroting.docx', 'Middel notitie', 'Zeta offerte.docx']);
    assert.equal(first.sortCut, false);
    for (const size of [1, 2, 3]) {
        const { rows, total } = await namePages(size);
        assert.equal(rows.length, total, `pages of ${size} hold every row once`);
        assert.equal(new Set(rows.map((d) => d.id)).size, total, `no row twice in pages of ${size}`);
        assert.deepEqual(rows.filter((d) => mine.has(d.id)).map((d) => d.name), ['Alpha begroting.docx', 'Middel notitie', 'Zeta offerte.docx'], `pages of ${size}`);
        assert.ok(rows.every((d) => d.name !== ''), 'every sealed name was opened');
    }
});

test('sorted by name over more sealed files than the window opens: the list says so, and the rest follow at its end', async () => {
    kit.setTier('managed');
    const before = process.env.DOCUMENTS_FILE_SEARCH_WINDOW;
    process.env.DOCUMENTS_FILE_SEARCH_WINDOW = '1';
    try {
        await kit.addFile({ title: 'Aaa oudste.docx' });
        const newest = await kit.addFile({ title: 'Bbb nieuwste.docx' });
        const { rows, total, cut } = await namePages(2);
        assert.equal(cut, true, 'not every sealed name was opened for the sort');
        assert.equal(rows.length, total);
        assert.equal(new Set(rows.map((d) => d.id)).size, total);
        const named = rows.findIndex((d) => d.id === newest.id);
        assert.ok(named >= 0 && rows[named].name === 'Bbb nieuwste.docx');
        const last = rows[rows.length - 1];
        assert.equal(last.docType, 'file', 'a sealed file whose name was not opened comes after every named row');
    } finally {
        if (before === undefined) delete process.env.DOCUMENTS_FILE_SEARCH_WINDOW; else process.env.DOCUMENTS_FILE_SEARCH_WINDOW = before;
    }
});

test('a new empty file filed into a project is the person\'s: leaving its chat no longer removes it', async () => {
    await kit.pg.query('CREATE TABLE IF NOT EXISTS conversation_messages (id TEXT PRIMARY KEY, conversation_id TEXT, role TEXT)');
    const blank = await kit.addFile({ title: 'Naamloos werkblad.docx' });
    await kit.files.holdBlank(blank.id, 'ann', 'conv-blank-1');
    assert.equal(await kit.store.setDocumentProject(blank.id, 'ann', 'p1'), true);
    assert.ok(!(await kit.files.untouchedBlanks('ann')).some((b) => b.documentId === blank.id));
    assert.equal(await kit.files.archiveBlank(blank.id, 'ann'), false);
});

const MACRO = { status: 415, errorClass: 'file_macro_unsupported', message: 'Files with macros (.docm, .xlsm, .pptm) cannot be added to Documents.' };
const refusedAs = (want) => (e) => e.status === want.status && e.errorClass === want.errorClass && (!want.message || e.message === want.message);

test('a file with macros is refused on every way in: added, a new version, saved from a chat', async () => {
    for (const format of ['docm', 'xlsm', 'pptm']) {
        await assert.rejects(kit.addFile({ title: `Macro.${format}`, versions: [kit.version(Buffer.from('PK macro'), format)] }), refusedAs(MACRO), format);
    }
    const doc = await kit.addFile();
    await assert.rejects(kit.files.addVersion(doc.id, 'ann', edit(V2, 'c1', { format: 'docm' })), refusedAs(MACRO));
    const { saveChatFileToLibrary } = require('../../usecases/files/libraryFileChat.mts');
    const key = 'users/ann/uploads/upload_1_Macro.docm';
    kit.storage.objects.set(key, Buffer.from('PK macro'));
    await assert.rejects(saveChatFileToLibrary({ conversationId: 'c1', name: 'Macro.docm', userId: 'ann' }, {
        readMessages: async () => [{ id: 'm1', role: 'user', attachments: [{ name: 'Macro.docm', type: 'application/vnd.ms-word.document.macroEnabled.12', storageKey: key, format: 'docm' }] }],
        appendRow: async () => undefined, files: kit.files, createConversation: async () => 'x', conversationTitle: async () => null,
        mayAddToProject: async () => true, storage: kit.storage, limits: { maxFileBytes: 0, maxVersions: 20 },
    }), refusedAs(MACRO));
});

test('a new version is held to the same rules as a file added: not empty, not over DOCUMENTS_FILE_MAX_MB, a kept format', async () => {
    const before = process.env.DOCUMENTS_FILE_MAX_MB;
    process.env.DOCUMENTS_FILE_MAX_MB = '1';
    try {
        const doc = await kit.addFile();
        const big = Buffer.alloc(1024 * 1024 + 1, 1);
        await assert.rejects(kit.files.addVersion(doc.id, 'ann', edit(big)), refusedAs({ status: 413, errorClass: 'file_too_large' }));
        await assert.rejects(kit.files.addVersion(doc.id, 'ann', edit(big, 'c1', { replace: { version: 1, conversationId: 'c1' } })), refusedAs({ status: 413, errorClass: 'file_too_large' }));
        await assert.rejects(kit.files.addVersion(doc.id, 'ann', edit(Buffer.alloc(0))), refusedAs({ status: 422, errorClass: 'file_empty' }));
        await assert.rejects(kit.files.addVersion(doc.id, 'ann', edit(V2, 'c1', { format: 'odt' })), refusedAs({ status: 415, errorClass: 'file_type_unsupported' }));
        assert.equal((await kit.files.getFile(doc.id, 'ann')).versions.length, 1, 'nothing was stored');
        process.env.DOCUMENTS_FILE_MAX_MB = '0';
        assert.equal((await kit.files.addVersion(doc.id, 'ann', edit(big))).status, 'written', '0 is unlimited');
    } finally {
        if (before === undefined) delete process.env.DOCUMENTS_FILE_MAX_MB; else process.env.DOCUMENTS_FILE_MAX_MB = before;
    }
});
