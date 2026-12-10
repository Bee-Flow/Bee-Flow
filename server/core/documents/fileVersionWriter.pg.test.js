'use strict';

/**
 * A library file inside a chat: its key opens only for a reader of its document; a change made in the chat becomes
 * the next version of the library file for somebody who may edit it (one file, one version line), and a copy in the
 * reader's own chat otherwise; the same turn's change is stored again under one number; an undo and a restore in the
 * chat reach the library file too. Against the real document store on PGlite (testUtils/libraryFile.testkit.js).
 *
 * Run: cd server && node --test core/documents/fileVersionWriter.pg.test.js
 */

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { useLibraryFileKit } = require('../../testUtils/libraryFile.testkit');
const { writeFileVersion, COPIED_NOTE } = require('./fileVersionWriter.mts');
const { readOwnFile, OfficeFileUnavailable, versionCard, createOfficeTurnFiles } = require('./officeFileVersions.mts');
const { collectChatFiles } = require('./chatFiles.mts');
const { officeFilesOf } = require('./officeFileRef.mts');
const { previewSourceOf } = require('./libraryFileSource.mts');
const { keepTurnVersion } = require('../../integrations/officeTurnVersion.mts');
const { executeUndoFileChangeAsync } = require('../../integrations/undoFileChangeTool.mts');
const { restoreFileVersion } = require('../../usecases/files/restoreFileVersion.mts');

const kit = useLibraryFileKit();
const sharing = () => require('../../stores/lib/documentSharing');
const V1 = Buffer.from('PK word bytes v1');
const CHANGED = Buffer.from('PK changed in the chat');

async function sharedFile(access) {
    const doc = await kit.addFile();
    if (access) await sharing().setSharing('document', doc.id, 'ann', { audience: 'organisation', access });
    const view = await kit.files.getFile(doc.id, 'ann');
    return { id: doc.id, fileKey: view.versions[0].storageKey };
}
const write = (userId, sourceKey, extra = {}) => writeFileVersion({
    userId, name: 'Jaarrekening 2025 klant.docx', bytes: CHANGED, format: 'docx', sourceKey, conversationId: 'c1', by: 'edit', maxVersions: 20, ...extra,
}, kit.storage);

test('a library key opens for a reader of the document only, sealed or not', async () => {
    kit.setTier('managed');
    const { id, fileKey } = await sharedFile(null);
    await assert.rejects(readOwnFile(fileKey, 'ben', kit.storage, 0), OfficeFileUnavailable, 'private: a colleague gets nothing');
    await assert.rejects(readOwnFile(fileKey, 'eve', kit.storage, 0), OfficeFileUnavailable);
    await sharing().setSharing('document', id, 'ann', { audience: 'organisation', access: 'view' });
    assert.equal(kit.sha(await readOwnFile(fileKey, 'ben', kit.storage, 0)), kit.sha(V1));
    const files = officeFilesOf(collectChatFiles([{ attachments: [{ name: 'X.docx', type: 'docx', storageKey: fileKey, format: 'docx' }] }], 'ben', { trusted: true }), 'ben');
    assert.equal(files[0]?.storageKey, fileKey, 'the chat tools resolve it as a file of the conversation');
    const source = await previewSourceOf(fileKey, 'ben', async () => Buffer.alloc(0), (s) => new Error(s));
    assert.equal(source.cacheId.length, 64, 'a sealed file is cached under a keyed id');
    assert.notEqual(source.cacheId, kit.sha(V1));
    assert.deepEqual(source.sealing.open(source.sealing.seal(Buffer.from('%PDF'))), Buffer.from('%PDF'));
});

test('only one writer can commit an edit on the same library version', async () => {
    const { id, fileKey } = await sharedFile(null);
    await write('ann', fileKey, { conversationId: 'first' });
    await assert.rejects(write('ann', fileKey, { conversationId: 'second', bytes: Buffer.from('PK another change') }), { errorClass: 'file_version_conflict' });
    assert.equal((await kit.files.getFile(id, 'ann')).versions.length, 2);
});

test('builders fill the original blank Office files as version 2', async () => {
    const { blankOfficeBytes } = require('../../usecases/files/blankOfficeFile.mts');
    const { blankDelivery } = require('../../integrations/blankOfficeDelivery.mts');
    const { createDocumentGuard } = require('../../integrations/builtFileGuard.mts');
    const { buildAndDeliver } = require('../../integrations/officeFileDelivery');
    const { executePresentationTool } = require('../../integrations/presentationTools');
    const { currentLibraryVersions } = require('./libraryChatFiles.mts');
    const builders = [
        ['word', 'docx', (ctx) => buildAndDeliver('create_word_document', { title: 'Plan', markdown: '# Plan\n\n| Kolom | Status |\n|---|---|\n| Werk | Klaar |' }, ctx)],
        ['excel', 'xlsx', (ctx) => buildAndDeliver('create_spreadsheet', { title: 'Plan', sheets: [{ name: 'Blad1', rows: [[2, 3, { formula: '=A1*B1' }]] }] }, ctx)],
        ['powerpoint', 'pptx', (ctx) => executePresentationTool({ title: 'Plan', slides: [{ title: 'Status', table: { columns: ['Werk', 'Status'], rows: [['Ontwerp', 'Klaar']] } }] }, ctx)],
    ];
    for (const [kind, format, build] of builders) {
        const bytes = await blankOfficeBytes(kind, { title: 'Untitled', sheetName: 'Blad1' });
        const name = `Untitled.${format}`;
        const doc = await kit.addFile({ title: name, origin: { kind: 'blank' }, versions: [kit.version(bytes, format, { by: 'blank' })] });
        await kit.files.holdBlank(doc.id, 'ann', 'c1');
        const [start] = (await kit.files.getFile(doc.id, 'ann')).versions;
        const rows = [{ role: 'assistant', files: [versionCard({ name, format, bytes, version: 1, key: start.storageKey, url: start.url, derivedFrom: { name, version: 1 } })] }];
        const current = await currentLibraryVersions(rows, 'ann');
        const officeFiles = createOfficeTurnFiles();
        officeFiles.isBlankKey = (id, key) => current.get(id)?.blank === true && current.get(id)?.storageKey === key;
        const ctx = { userId: 'ann', conversationId: 'c1', chatFiles: collectChatFiles(rows, 'ann', { trusted: true }), officeFiles };
        assert.equal(blankDelivery(format, { newFile: true }, ctx, kit.storage), undefined);
        const refused = await createDocumentGuard({ basedOn: name }, ctx, { made: () => [], basedOnName: async () => null });
        assert.match(refused.error, /the blank file of this chat/);
        const result = await build({ ...ctx, storeBlank: blankDelivery(format, {}, ctx, kit.storage) });
        assert.equal(result.error, undefined, result.error);
        assert.deepEqual([result.file.documentId, result.version], [doc.id, 2]);
        assert.deepEqual((await kit.files.getFile(doc.id, 'ann')).versions.map((v) => v.by), ['blank', 'edit']);
    }
});

test('an editor\'s change is the next version of the library file; a reader keeps a copy in their own chat', async () => {
    const reader = await sharedFile('view');
    const copy = await write('ben', reader.fileKey);
    assert.equal(copy.copied, true);
    assert.ok(copy.key.startsWith('users/ben/documents/'), 'the copy is the reader\'s own');
    assert.equal(copy.library, undefined);
    assert.equal((await kit.files.getFile(reader.id, 'ann')).document.file.version, 1, 'the file in Documents is unchanged');
    assert.match(COPIED_NOTE, /unchanged/);

    const editor = await sharedFile('edit');
    const mine = await write('ben', editor.fileKey);
    assert.deepEqual(mine.library, { documentId: editor.id, version: 2 });
    assert.equal(mine.url, `/api/studio-documents/${editor.id}/file/download?version=2`);
    const again = await write('ben', mine.key, { bytes: Buffer.from('PK second edit, same turn'), replaceVersion: 2 });
    assert.deepEqual(again.library, { documentId: editor.id, version: 2 }, 'the same turn stores again under one number');
    const view = await kit.files.getFile(editor.id, 'ann');
    assert.deepEqual(view.versions.map((v) => [v.version, v.by, v.createdBy, v.conversationId]), [[1, 'upload', 'ann', null], [2, 'edit', 'ben', 'c1']], 'one version line, seen from Documents');
});

test('undo in the chat takes the library version back; a restore in the chat is the next library version', async () => {
    const { id, fileKey } = await sharedFile(null);
    const written = await write('ann', fileKey);
    const name = 'Jaarrekening 2025 klant.docx';
    const cardOf = (key, version) => versionCard({ name, version, derivedFrom: { name, version: 1 }, key, url: '', format: 'docx', bytes: V1 });
    const turn = createOfficeTurnFiles();
    const chatFiles = collectChatFiles([{ files: [cardOf(fileKey, 1)] }], 'ann', { trusted: true });
    turn.versions.push(...collectChatFiles([{ files: [cardOf(written.key, 2)] }], 'ann', { trusted: true }));
    keepTurnVersion(turn, { line: name, name, version: 2, derivedFrom: { name, version: 1 }, changed: [], summary: '', url: written.url, library: written.library });
    const undone = await executeUndoFileChangeAsync({ file: { name } }, { userId: 'ann', chatFiles, officeFiles: turn, conversationId: 'c1' }, kit.storage);
    assert.equal(undone.version, 1);
    assert.equal(undone.note, undefined);
    assert.equal((await kit.files.getFile(id, 'ann')).versions.length, 1, 'the version is gone from Documents too');
    assert.equal(undone.file.url, `/api/studio-documents/${id}/file/download?version=1`, 'the card of a library version downloads from its own route');

    const later = await write('ann', fileKey, { conversationId: 'c2' });
    const messages = [{ id: 'm1', role: 'assistant', files: [cardOf(fileKey, 1), cardOf(later.key, 2)] }];
    const appended = [];
    const out = await restoreFileVersion({ key: fileKey, conversationId: 'c2', userId: 'ann' }, {
        readMessages: async () => messages, appendRow: async (_id, _user, row) => { appended.push(row); }, storage: kit.storage, limits: { maxFileBytes: 0, maxVersions: 20 },
    });
    assert.equal(out.card.officeOf.version, 3);
    assert.deepEqual([out.card.documentId, out.card.officeOf.library], [id, { documentId: id }], 'the card names its file in Documents: the version list is the library\'s');
    const view = await kit.files.getFile(id, 'ann');
    assert.deepEqual(view.versions.map((v) => [v.version, v.by, v.from]), [[1, 'upload', null], [2, 'edit', null], [3, 'restore', 1]]);
    assert.equal(appended.length, 1);
});

test('an incognito chat stores nothing: no version of a library file, no copy of its own', async () => {
    const { executeOfficeEdit } = require('../../integrations/officeFileTools.mts');
    const { id, fileKey } = await sharedFile(null);
    const before = kit.storage.objects.size;
    const chatFiles = collectChatFiles([{ files: [versionCard({ name: 'Plan.docx', version: 1, derivedFrom: { name: 'Plan.docx', version: 1 }, key: fileKey, url: '', format: 'docx', bytes: V1 })] }], 'ann', { trusted: true });
    const out = await executeOfficeEdit({ file: { name: 'Plan.docx' }, operations: [{ op: 'replace_text', find: 'a', replace: 'b' }] }, { userId: 'ann', incognito: true, chatFiles }, { storage: kit.storage });
    assert.match(out.error, /incognito/i);
    assert.equal(kit.storage.objects.size, before, 'no object was written');
    assert.equal((await kit.files.getFile(id, 'ann')).versions.length, 1);
});

test('a version Documents refuses (over DOCUMENTS_FILE_MAX_MB) is a plain sentence for office_edit and a 413 for the chat\'s restore', async () => {
    const before = process.env.DOCUMENTS_FILE_MAX_MB;
    const { id, fileKey } = await sharedFile(null);
    const big = Buffer.alloc(1024 * 1024 + 1, 1);
    const { key: bigKey } = await write('ann', fileKey, { conversationId: 'c3', bytes: big });
    await write('ann', bigKey, { conversationId: 'c4', bytes: Buffer.from('PK small again') });
    process.env.DOCUMENTS_FILE_MAX_MB = '1';
    try {
        const tooLarge = 'This file is larger than Documents keeps.';
        await assert.rejects(write('ann', fileKey, { bytes: Buffer.concat([big, Buffer.from('x')]) }), (e) => e instanceof OfficeFileUnavailable && e.message === tooLarge,
            'office_edit answers the model with the sentence of an OfficeFileUnavailable');
        const name = 'Jaarrekening 2025 klant.docx';
        const cardOf = (storageKey, version) => versionCard({ name, version, derivedFrom: { name, version: 1 }, key: storageKey, url: '', format: 'docx', bytes: V1 });
        const messages = [{ id: 'm1', role: 'assistant', files: [cardOf(fileKey, 1), cardOf(bigKey, 2)] }];
        await assert.rejects(restoreFileVersion({ key: bigKey, conversationId: 'c3', userId: 'ann' }, {
            readMessages: async () => messages, appendRow: async () => undefined, storage: kit.storage, limits: { maxFileBytes: 0, maxVersions: 20 },
        }), (e) => e.status === 413 && e.code === 'file_too_large' && e.expose === true && e.message === tooLarge);
        assert.equal((await kit.files.getFile(id, 'ann')).versions.length, 3, 'nothing over the cap was stored');
    } finally {
        if (before === undefined) delete process.env.DOCUMENTS_FILE_MAX_MB; else process.env.DOCUMENTS_FILE_MAX_MB = before;
    }
});
