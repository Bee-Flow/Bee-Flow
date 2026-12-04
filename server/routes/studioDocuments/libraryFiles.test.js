'use strict';

/**
 * The library file routes (libraryFiles.mts) over the real document store on PGlite and an object store in memory:
 * an upload keeps the file byte for byte (sealed at rest under encryption), the list returns it on request, a reader
 * cannot write a version, another organisation gets the 404, a conversion makes a page and keeps the file, a file of a
 * conversation is saved with its versions, and "Ask Bee" puts the file's card into a conversation.
 * Organisation isolation of every :id route: tenantIsolation.matrix.test.js (kind libraryFile).
 *
 * Run: cd server && node --test routes/studioDocuments/libraryFiles.test.js
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const { useLibraryFileKit } = require('../../testUtils/libraryFile.testkit');

const kit = useLibraryFileKit();
const DOCX = Buffer.concat([Buffer.from('PK\u0003\u0004'), Buffer.from('a word file, not converted on the way in')]);
const DOCX_MIME = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
const pages = [];
const appended = [];
let messages = [];
/** Other conversations of ann, by id. */
const chats = new Map();

const droppedChats = [];
/** The chats made, with the title each was given. */
const createdChats = [];

function server() {
    const { makeLibraryFilesRouter } = require('./libraryFiles.mts');
    const { makeBlankFileDeps } = require('./libraryFileDeps.mts');
    const chatDeps = () => ({
        files: kit.files,
        readMessages: async (id, userId) => (userId !== 'ann' && userId !== 'cas' ? null : id === 'c1' ? messages : chats.get(id) ?? null),
        appendRow: async (id, userId, row) => { appended.push({ id, userId, row }); },
        createConversation: async (userId, projectId, title) => { createdChats.push({ userId, projectId, title }); return 'new-chat'; },
        conversationTitle: async () => 'Jaarrekening netjes maken',
        mayAddToProject: async (userId, projectId) => projectId === 'p1' && userId === 'ann',
        storage: kit.storage,
        limits: { maxFileBytes: 0, maxVersions: 20 },
    });
    const router = makeLibraryFilesRouter({
        blank: () => ({ ...makeBlankFileDeps(kit.files, chatDeps()), deleteConversation: async (id, userId) => { droppedChats.push([id, userId]); } }),
        requireAuth: (req, res, next) => (req.session?.user ? next() : res.status(401).json({ error: 'Authentication required' })),
        acts: {
            scan: async () => ({ clean: true }),
            importPage: async (input) => { pages.push(input); return { document: await kit.store.createDocument({ userId: input.userId, name: 'Page', docType: 'page', bodyHtml: '<p>x</p>', settings: input.settings }), picturesLeftOut: false }; },
        },
        chat: chatDeps,
        maxVersions: () => 20,
    });
    const app = express();
    app.use(express.json());
    app.use((req, _res, next) => { const user = req.get('x-user'); if (user) req.session = { user: { id: user } }; next(); });
    app.use('/api/studio-documents', router);
    app.use((err, _req, res, _next) => res.status(err.status || 500).json({ code: err.code, error: err.message }));
    return app.listen(0);
}

let http;
let base;
test.before(() => { http = server(); base = `http://127.0.0.1:${http.address().port}/api/studio-documents`; });
test.after(() => http.close());

async function call(method, path, { user = 'ann', body } = {}) {
    const res = await fetch(`${base}${path}`, { method, headers: { 'x-user': user, ...(body ? { 'content-type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined });
    const type = res.headers.get('content-type') || '';
    return { status: res.status, body: type.includes('json') ? await res.json() : Buffer.from(await res.arrayBuffer()), type };
}
async function upload(bytes, type, name, fileName = 'upload.bin', user = 'ann') {
    const form = new FormData();
    form.append('file', new Blob([bytes], { type }), fileName);
    if (name) form.append('name', name);
    const res = await fetch(`${base}/files`, { method: 'POST', headers: { 'x-user': user }, body: form });
    return { status: res.status, body: await res.json() };
}

test('an upload keeps the file: the same bytes come back, nothing readable at rest, listed on request', async () => {
    kit.setTier('managed');
    const made = await upload(DOCX, DOCX_MIME, 'Jaarrekening 2025.docx');
    assert.equal(made.status, 201);
    const id = made.body.document.id;
    assert.equal(made.body.document.docType, 'file');
    assert.equal(made.body.document.name, 'Jaarrekening 2025.docx');
    const down = await call('GET', `/${id}/file/download`);
    assert.equal(down.status, 200);
    assert.equal(kit.sha(down.body), kit.sha(DOCX), 'sha before = sha after');
    const { document, file } = await kit.rows(id);
    assert.ok(!JSON.stringify([document, file]).includes('Jaarrekening'), 'no readable title at rest');
    const view = await call('GET', `/${id}/file`);
    assert.deepEqual(view.body.versions.map((v) => [v.version, v.by]), [[1, 'upload']]);
    assert.equal(view.body.canEdit, true);
    assert.equal((await upload(Buffer.from('a,b'), 'text/csv')).status, 415, 'a type the library does not keep');
});

test('a reader cannot restore, another organisation gets the 404, the owner restores', async () => {
    const made = await upload(DOCX, DOCX_MIME, 'Offer.docx');
    const id = made.body.document.id;
    await require('../../stores/lib/documentSharing').setSharing('document', id, 'ann', { audience: 'organisation', access: 'view' });
    await kit.files.addVersion(id, 'ann', { bytes: Buffer.from('PK v2'), format: 'docx', meta: { by: 'edit', conversationId: 'c1' }, maxVersions: 20 });
    assert.equal((await call('GET', `/${id}/file`, { user: 'ben' })).body.canEdit, false);
    const reader = await call('POST', `/${id}/file/restore`, { user: 'ben', body: { version: 1 } });
    assert.deepEqual([reader.status, reader.body.code], [403, 'file_read_only']);
    for (const [method, path] of [['GET', `/${id}/file`], ['GET', `/${id}/file/download`], ['POST', `/${id}/file/restore`], ['POST', `/${id}/file/convert`], ['POST', `/${id}/file/chat`]]) {
        const res = await call(method, path, { user: 'eve', body: method === 'POST' ? (path.endsWith('restore') ? { version: 1 } : {}) : undefined });
        assert.equal(res.status, 404, `${method} ${path}`);
    }
    const restored = await call('POST', `/${id}/file/restore`, { body: { version: 1 } });
    assert.deepEqual([restored.status, restored.body.version], [200, 3]);
});

test('turning a Word file into a text makes a page made from it, and keeps the file', async () => {
    const made = await upload(DOCX, DOCX_MIME, 'Brief.docx');
    const id = made.body.document.id;
    const page = await call('POST', `/${id}/file/convert`, { body: {} });
    assert.equal(page.status, 201);
    assert.equal(page.body.document.docType, 'page');
    assert.equal(page.body.document.copyOf, `file:${id}`);
    assert.deepEqual(pages.at(-1).settings, { convertedFrom: { documentId: id, version: 1 } });
    assert.equal(kit.sha(pages.at(-1).file.buffer), kit.sha(DOCX), 'the page is read from the kept bytes');
    assert.equal((await call('GET', `/${id}/file`)).status, 200, 'the file is still there');
    const listed = await kit.store.listDocumentsPage('ann', { includeFiles: true });
    assert.equal(listed.documents.find((d) => d.id === page.body.document.id).copyOf, `file:${id}`, 'the list can fold the page under its file');
});

test('a file of a conversation is saved with its versions; the chat keeps its own', async () => {
    const upKey = 'users/ann/uploads/upload_1_offer.docx';
    const editKey = 'users/ann/documents/2_ab_offer.docx';
    kit.storage.objects.set(upKey, Buffer.from('PK upload'));
    kit.storage.objects.set(editKey, Buffer.from('PK edited in chat'));
    const card = (key, version) => ({ name: 'Offer.docx', source: 'office_edit', officeOf: { name: 'Offer.docx', version, storageKey: key, format: 'docx', derivedFrom: { name: 'Offer.docx', version: 1 } } });
    messages = [{ id: 'm1', role: 'user', attachments: [{ name: 'Offer.docx', type: DOCX_MIME, storageKey: upKey, format: 'docx', extractedText: 'Offer' }] }, { id: 'm2', role: 'assistant', files: [card(editKey, 2)] }];
    const saved = await call('POST', '/files/from-chat', { body: { conversationId: 'c1', name: 'Offer.docx' } });
    assert.equal(saved.status, 201);
    const view = await call('GET', `/${saved.body.document.id}/file`);
    assert.deepEqual(view.body.versions.map((v) => [v.version, v.by, v.conversationId]), [[1, 'upload', 'c1'], [2, 'conversation', 'c1']]);
    assert.deepEqual(view.body.document.file.origin, { kind: 'conversation', conversationId: 'c1', line: 'Offer.docx', conversationTitle: 'Jaarrekening netjes maken' });
    assert.equal(kit.storage.objects.has(editKey), true, 'the chat keeps its own versions');
    // The conversation file sweep may delete the chat's objects once the chat is gone: the library has its own bytes.
    kit.storage.objects.delete(upKey);
    kit.storage.objects.delete(editKey);
    for (const [version, bytes] of [[1, 'PK upload'], [2, 'PK edited in chat']]) {
        const down = await call('GET', `/${saved.body.document.id}/file/download?version=${version}`);
        assert.equal(down.status, 200);
        assert.equal(down.body.toString(), bytes, `version ${version} still downloads after the chat object is gone`);
    }
    kit.storage.objects.set(upKey, Buffer.from('PK upload'));
    kit.storage.objects.set(editKey, Buffer.from('PK edited in chat'));
    assert.equal((await call('POST', '/files/from-chat', { user: 'ben', body: { conversationId: 'c1', name: 'Offer.docx' } })).status, 404, 'somebody else\'s conversation');
    chats.set('c2', messages.map((m) => ({ ...m })));
    const project = await call('POST', '/files/from-chat', { body: { conversationId: 'c2', name: 'Offer.docx', projectId: 'p1' } });
    assert.equal(project.status, 201);
    assert.equal(project.body.document.projectId, 'p1', 'moved into the project');
    assert.equal((await call('POST', '/files/from-chat', { body: { conversationId: 'c2', name: 'Offer.docx', projectId: 'p2' } })).body.code, 'project_role');
});

test('saving the same file of a conversation again keeps one library file; newer chat versions become its next versions', async () => {
    kit.setTier('managed');
    const upKey = 'users/ann/uploads/upload_9_plan.docx';
    const v2Key = 'users/ann/documents/9_ab_plan.docx';
    const v3Key = 'users/ann/documents/9_cd_plan.docx';
    kit.storage.objects.set(upKey, Buffer.from('PK plan upload'));
    kit.storage.objects.set(v2Key, Buffer.from('PK plan v2'));
    kit.storage.objects.set(v3Key, Buffer.from('PK plan v3'));
    const card = (key, version) => ({ name: 'Plan 2026.docx', source: 'office_edit', officeOf: { name: 'Plan 2026.docx', version, storageKey: key, format: 'docx', derivedFrom: { name: 'Plan 2026.docx', version: version - 1 } } });
    const chat = [{ id: 'p-m1', role: 'user', attachments: [{ name: 'Plan 2026.docx', type: DOCX_MIME, storageKey: upKey, format: 'docx', extractedText: 'Plan' }] }, { id: 'p-m2', role: 'assistant', files: [card(v2Key, 2)] }];
    chats.set('c-plan', chat);
    const first = await call('POST', '/files/from-chat', { body: { conversationId: 'c-plan', name: 'Plan 2026.docx' } });
    assert.equal(first.status, 201);
    assert.equal(first.body.alreadyInDocuments, false);
    const id = first.body.document.id;
    const { file } = await kit.rows(id);
    assert.ok(file.origin_key, 'the file can be found again by where it came from');
    assert.ok(!file.origin_key.includes('c-plan') && !file.origin_key.toLowerCase().includes('plan 2026'), 'nothing readable in the lookup key');

    const again = await call('POST', '/files/from-chat', { body: { conversationId: 'c-plan', name: 'Plan 2026.docx' } });
    assert.equal(again.status, 200, 'the second save is not a second file');
    assert.deepEqual([again.body.document.id, again.body.alreadyInDocuments], [id, true]);
    const files = await kit.pg.query("SELECT COUNT(*)::int AS n FROM studio_document_files f JOIN studio_documents d ON d.id = f.document_id WHERE d.user_id = 'ann' AND d.doc_type = 'file'");
    const before = files.rows[0].n;

    chat.push({ id: 'p-m3', role: 'assistant', files: [card(v3Key, 3)] });
    const newer = await call('POST', '/files/from-chat', { body: { conversationId: 'c-plan', name: 'Plan 2026.docx' } });
    assert.deepEqual([newer.status, newer.body.document.id, newer.body.alreadyInDocuments], [200, id, true]);
    const view = await call('GET', `/${id}/file`);
    assert.deepEqual(view.body.versions.map((v) => [v.version, v.by]), [[1, 'upload'], [2, 'conversation'], [3, 'conversation']], 'the chat\'s newer version is the library file\'s next');
    assert.equal((await call('GET', `/${id}/file/download?version=3`)).body.toString(), 'PK plan v3');
    const once = await call('POST', '/files/from-chat', { body: { conversationId: 'c-plan', name: 'Plan 2026.docx' } });
    assert.equal(once.body.document.file.versions, 3, 'a version already kept is not added twice');
    const after = await kit.pg.query("SELECT COUNT(*)::int AS n FROM studio_document_files f JOIN studio_documents d ON d.id = f.document_id WHERE d.user_id = 'ann' AND d.doc_type = 'file'");
    assert.equal(after.rows[0].n, before, 'still one library file for this chat file');

    chats.set('c-plan-2', chat.map((m) => ({ ...m })));
    const otherChat = await call('POST', '/files/from-chat', { body: { conversationId: 'c-plan-2', name: 'Plan 2026.docx' } });
    assert.equal(otherChat.status, 201, 'the same name from another conversation is another file');

    // Two saves at once: the second row is refused by the unique origin key, and that save answers with the first file.
    kit.setTier('none');
    const originRef = { conversationId: 'c-plan-3', line: 'Plan 2026.docx' };
    const made = await kit.addFile({ originRef });
    await assert.rejects(kit.addFile({ originRef }), (e) => e.errorClass === 'already_in_documents' && e.status === 409);
    assert.equal(await kit.files.findByOrigin('ann', { conversationId: 'c-plan-3', line: 'PLAN 2026.docx' }), made.id, 'found in clear too, whatever the case of the name');
    assert.equal(await kit.files.findByOrigin('ben', originRef), null, 'only the person who saved it');
});

test('Ask Bee puts the file\'s card into a new chat, for a reader too, a picture as well', async () => {
    const made = await upload(DOCX, DOCX_MIME, 'Plan');
    const id = made.body.document.id;
    const asked = await call('POST', `/${id}/file/chat`, { body: {} });
    assert.equal(asked.status, 200);
    assert.equal(asked.body.conversationId, 'new-chat');
    const { officeOf } = asked.body.card;
    assert.equal(officeOf.name, 'Plan.docx', 'the chat names it with its extension');
    assert.deepEqual(officeOf.library, { documentId: id }, 'the chat reads its versions from Documents');
    assert.match(officeOf.storageKey, new RegExp(`^users/ann/library/${id}/v1-`));
    assert.match(appended.at(-1).row.content, /each change becomes its next version/);
    assert.equal(createdChats.at(-1).title, 'Plan.docx', 'the new chat is called after its file until it is named');
    const png = await upload(Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex'), 'image/png', 'logo.png');
    const picture = await call('POST', `/${png.body.document.id}/file/chat`, { body: {} });
    assert.equal(picture.status, 200, 'a picture goes into the chat as a file of it');
    assert.deepEqual([picture.body.card.kind, picture.body.card.officeOf.name, picture.body.card.mimeType], ['image', 'logo.png', 'image/png']);
    assert.match(picture.body.card.officeOf.storageKey, /^users\/ann\/library\//, 'the library\'s own sealed version, not a copy');
    assert.match(appended.at(-1).row.content, /view_image/);
});

test('storage that is down is a 503 and a lost object a 404, never a 500', async () => {
    const made = await upload(DOCX, DOCX_MIME, 'Notulen.docx');
    const id = made.body.document.id;
    const { versions } = await kit.rows(id);
    const available = kit.storage.isAvailable;
    kit.storage.isAvailable = () => false;
    try {
        for (const [method, path, body] of [['GET', `/${id}/file/download`], ['POST', `/${id}/file/restore`, { version: 1 }], ['POST', `/${id}/file/convert`, {}]]) {
            const res = await call(method, path, { body });
            assert.deepEqual([res.status, res.body.code], [503, 'storage_unavailable'], `${method} ${path}`);
        }
        const added = await upload(DOCX, DOCX_MIME, 'Later.docx');
        assert.deepEqual([added.status, added.body.code], [503, 'storage_unavailable'], 'an upload while storage is down');
    } finally {
        kit.storage.isAvailable = available;
    }
    kit.storage.objects.delete(versions[0].storage_key);
    const lost = await call('GET', `/${id}/file/download`);
    assert.deepEqual([lost.status, lost.body.code], [404, 'file_not_found']);
});

test('a file with macros is refused with its own sentence, whatever type it declares', async () => {
    for (const [type, fileName] of [['application/vnd.ms-word.document.macroEnabled.12', 'Brief.docm'], ['application/octet-stream', 'Cijfers.xlsm'], [DOCX_MIME, 'Deck.pptm']]) {
        const res = await upload(DOCX, type, undefined, fileName);
        assert.equal(res.status, 415, fileName);
        assert.equal(res.body.code, 'file_macro_unsupported', fileName);
        assert.match(res.body.error, /macros/);
    }
    assert.equal((await upload(DOCX, DOCX_MIME, undefined, 'Brief.docx')).status, 201, 'a plain Word file is kept');
});

test('New: an empty Word file and the chat it opens in, in the list at once; left untouched, it goes', async () => {
    await kit.pg.query('CREATE TABLE IF NOT EXISTS conversation_messages (id TEXT PRIMARY KEY, conversation_id TEXT, role TEXT)');
    assert.equal((await call('POST', '/files/new', { body: { kind: 'pdf', name: 'x', sheetName: 'Blad1' } })).status, 400, 'a PDF is made from a document, not started empty');
    const made = await call('POST', '/files/new', { body: { kind: 'word', name: 'Naamloos document', sheetName: 'Blad1' } });
    assert.equal(made.status, 201);
    assert.equal(made.body.document.name, 'Naamloos document.docx');
    assert.equal(made.body.conversationId, 'new-chat');
    assert.equal(made.body.card.officeOf.name, 'Naamloos document.docx');
    assert.match(appended.at(-1).row.content, /new and empty.*saveAs/, 'Bee names the new file with its first change');
    const id = made.body.document.id;
    const listed = (await kit.store.listDocumentsPage('ann', { includeFiles: true })).documents.map((d) => d.id);
    assert.ok(listed.includes(id), 'in Documents at once, as the chat says');
    assert.equal((await call('POST', '/files/new', { user: 'ann', body: { kind: 'word', name: 'Plan', sheetName: 'Blad1', projectId: 'p2' } })).status, 403);
    assert.deepEqual((await call('POST', '/files/new/abandon', { user: 'ben', body: { documentId: id } })).body, { removed: false });
    assert.deepEqual((await call('POST', '/files/new/abandon', { body: { documentId: id } })).body, { removed: true });
    assert.deepEqual(droppedChats, [['new-chat', 'ann']]);
    assert.equal(await kit.files.getFile(id, 'ann'), null, 'the empty file is gone');
});

test('New: an empty file opened again from Documents (Bewerken) is the person\'s, and leaving its first chat keeps it', async () => {
    await kit.pg.query('CREATE TABLE IF NOT EXISTS conversation_messages (id TEXT PRIMARY KEY, conversation_id TEXT, role TEXT)');
    const made = await call('POST', '/files/new', { body: { kind: 'word', name: 'Naamloos document 7', sheetName: 'Blad1' } });
    const id = made.body.document.id;
    assert.equal((await call('POST', `/${id}/file/chat`, { body: {} })).status, 200);
    assert.deepEqual((await call('POST', '/files/new/abandon', { body: { documentId: id } })).body, { removed: false });
    assert.ok(await kit.files.getFile(id, 'ann'), 'the file stays');
});

async function uploadVersion(id, bytes, type, fileName, user = 'ann') {
    const form = new FormData();
    form.append('file', new Blob([bytes], { type }), fileName);
    const res = await fetch(`${base}/${id}/file/versions`, { method: 'POST', headers: { 'x-user': user }, body: form });
    return { status: res.status, body: await res.json() };
}

test('an upload as the next version of a file: by upload, owner or editor only, the same kind of file only', async () => {
    const made = await upload(DOCX, DOCX_MIME, 'Begroting.docx');
    const id = made.body.document.id;
    const v2 = Buffer.concat([DOCX, Buffer.from(' with the new figures')]);
    const added = await uploadVersion(id, v2, DOCX_MIME, 'Begroting (1).docx');
    assert.equal(added.status, 201);
    assert.equal(added.body.document.id, id);
    assert.equal(added.body.file.version, 2);
    assert.deepEqual(added.body.file.versions.map((v) => [v.version, v.by]), [[1, 'upload'], [2, 'upload']]);
    assert.equal(added.body.document.name, 'Begroting.docx', 'the file keeps its name');
    assert.equal(kit.sha((await call('GET', `/${id}/file/download?version=2`)).body), kit.sha(v2));
    const same = await uploadVersion(id, v2, DOCX_MIME, 'Begroting.docx');
    assert.deepEqual([same.status, same.body.file.version, same.body.file.versions.length], [200, 2, 2], 'the same bytes again make no version');

    const pdf = await uploadVersion(id, Buffer.from('%PDF-1.4 a pdf'), 'application/pdf', 'Begroting.pdf');
    assert.deepEqual([pdf.status, pdf.body.code], [415, 'file_kind_differs']);
    assert.match(pdf.body.error, /Word/, 'says which kind of file this one is');
    assert.equal((await uploadVersion(id, DOCX, 'application/vnd.ms-word.document.macroEnabled.12', 'Begroting.docm')).body.code, 'file_macro_unsupported');

    await require('../../stores/lib/documentSharing').setSharing('document', id, 'ann', { audience: 'organisation', access: 'view' });
    assert.deepEqual((await uploadVersion(id, DOCX, DOCX_MIME, 'x.docx', 'ben')).body.code, 'file_read_only');
    assert.equal((await uploadVersion(id, DOCX, DOCX_MIME, 'x.docx', 'eve')).status, 404, 'another organisation');
    await require('../../stores/lib/documentSharing').setSharing('document', id, 'ann', { audience: 'organisation', access: 'edit' });
    const byEditor = await uploadVersion(id, Buffer.from('PK\u0003\u0004 from ben'), DOCX_MIME, 'x.docx', 'ben');
    assert.deepEqual([byEditor.status, byEditor.body.file.version], [201, 3], 'an editor it is shared with adds the next version');
});

test('a download is named with the file\'s extension, also when its title lost it', async () => {
    const made = await upload(DOCX, DOCX_MIME, 'Memo.docx');
    const id = made.body.document.id;
    await kit.pg.query('UPDATE studio_document_files SET title = $2 WHERE document_id = $1', [id, 'Memo vakantieregel 2027']);
    const res = await fetch(`${base}/${id}/file/download`, { headers: { 'x-user': 'ann' } });
    assert.match(res.headers.get('content-disposition'), /Memo vakantieregel 2027\.docx/);
});

test('saving a chat file that is already a Documents file answers that file, so every file action can save first', async () => {
    // Another person of the organisation than the tests above: the add limit counts per person.
    const made = await upload(DOCX, DOCX_MIME, 'Contract.docx', 'upload.bin', 'cas');
    const id = made.body.document.id;
    const asked = await call('POST', `/${id}/file/chat`, { user: 'cas', body: {} });
    chats.set('c-lib', [{ id: 'l-m1', role: 'assistant', files: [asked.body.card] }]);
    const saved = await call('POST', '/files/from-chat', { user: 'cas', body: { conversationId: 'c-lib', name: 'Contract.docx' } });
    assert.ok(saved.body.document, JSON.stringify(saved.body));
    assert.deepEqual([saved.status, saved.body.document.id, saved.body.alreadyInDocuments], [200, id, true]);
});

test('a file saved from a chat names the line it came from, and every file action works on it at once', async () => {
    const upKey = 'users/cas/uploads/upload_7_notes.docx';
    kit.storage.objects.set(upKey, Buffer.from('PK notes'));
    chats.set('c-act', [{ id: 'a-m1', role: 'user', attachments: [{ name: 'Notes.docx', type: DOCX_MIME, storageKey: upKey, format: 'docx', extractedText: 'Notes' }] }]);
    const saved = await call('POST', '/files/from-chat', { user: 'cas', body: { conversationId: 'c-act', name: 'Notes.docx' } });
    assert.equal(saved.status, 201);
    const id = saved.body.document.id;
    assert.equal(saved.body.document.file.origin.line, 'Notes.docx', 'the list can fold the chat row under its file');
    const folder = await kit.store.createFolder('cas', 'Brieven', null);
    assert.equal((await kit.store.updateDocument(id, 'cas', { folderId: folder.id })).folderId, folder.id, 'moved into a folder');
    assert.equal((await kit.store.updateDocument(id, 'cas', { name: 'Notulen' })).name, 'Notulen.docx', 'renamed');
    await require('../../stores/lib/documentSharing').setSharing('document', id, 'cas', { audience: 'organisation', access: 'edit' });
    assert.equal((await call('GET', `/${id}/file`, { user: 'ben' })).status, 200, 'shared');
    assert.equal((await call('POST', `/${id}/file/chat`, { user: 'cas', body: {} })).status, 200, 'opened in a new chat');
    assert.equal((await uploadVersion(id, Buffer.from('PK\u0003\u0004 notes v2'), DOCX_MIME, 'Notes.docx', 'ben')).status, 201, 'a new version uploaded');
    assert.equal((await call('POST', `/${id}/file/restore`, { user: 'cas', body: { version: 1 } })).status, 200, 'restored');
    const again = await call('POST', '/files/from-chat', { user: 'cas', body: { conversationId: 'c-act', name: 'Notes.docx' } });
    assert.deepEqual([again.status, again.body.document.id], [200, id], 'saving again is the same file, after a rename too');
});

test('a picture takes a new version like any file; the same picture again says it is the newest already', async () => {
    const { logoPng } = require('../../testUtils/pictureFixtures');
    const first = await logoPng(120, 60);
    // Another person than the tests above: the add limit counts per person.
    const made = await upload(first, 'image/png', 'logo.png', 'logo.png', 'ben');
    const id = made.body.document.id;
    const second = await logoPng(120, 60, '#c81e1e');
    const added = await uploadVersion(id, second, 'image/png', 'logo.png', 'ben');
    assert.deepEqual([added.status, added.body.file.version, added.body.file.added], [201, 2, true], JSON.stringify(added.body));
    assert.equal(kit.sha((await call('GET', `/${id}/file/download?version=2`, { user: 'ben' })).body), kit.sha(second));
    const same = await uploadVersion(id, second, 'image/png', 'logo.png', 'ben');
    assert.deepEqual([same.status, same.body.file.version, same.body.file.added], [200, 2, false]);
});
