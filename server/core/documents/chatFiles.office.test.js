// @typecheck
/**
 * The files of a chat that office_inspect / office_edit can open (core/documents/chatFiles.mts,
 * officeFileRef.mts, chatFilesPrompt.mts):
 *   - an Office upload or PDF keeps its storage key, format and hash, but only under the asking
 *     person's own prefix (also for a stored sidecar: a shared conversation does not lend keys);
 *   - the card of a stored version (`officeOf`) is a file of the conversation under the same name,
 *     so the name finds its latest version and version 1 is the upload;
 *   - the list of files tells the model which version is the latest.
 *
 * Run: cd server && node --test core/documents/chatFiles.office.test.js
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');

const { collectChatFiles } = require('./chatFiles.mts');
const { officeFilesOf, resolveOfficeFile, isOfficeCandidateName } = require('./officeFileRef.mts');
const { filesManifest } = require('./chatFilesPrompt.mts');
const { markPersistedSidecars } = require('../conversation/historyMerge');

const upload = (/** @type {string} */ owner) => ({
    name: 'report.docx', type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    storageKey: `users/${owner}/uploads/upload_1_report.docx`, format: 'docx', packageHash: 'a'.repeat(64),
    extractedText: '[Word Document: report.docx]\n---\nQuarterly figures\n---', read: { state: 'read' },
});
const card = (/** @type {number} */ version, /** @type {string} */ owner = 'me') => ({
    kind: 'word', name: 'report.docx', url: `/api/storage/file/users/${owner}/documents/v${version}_report.docx`, source: 'office_edit',
    officeOf: { name: 'report.docx', version, derivedFrom: { name: 'report.docx', version: version - 1 }, storageKey: `users/${owner}/documents/v${version}_report.docx`, format: 'docx', packageHash: 'b'.repeat(64) },
});

test('an Office upload keeps its key, format and hash only under the person\'s own prefix', () => {
    const stored = [{ role: 'user', attachments: [upload('me'), { ...upload('someone-else'), name: 'theirs.docx' }] }];
    markPersistedSidecars(stored);
    const files = collectChatFiles(stored, 'me');
    assert.equal(files[0].storageKey, 'users/me/uploads/upload_1_report.docx');
    assert.equal(files[0].format, 'docx');
    assert.equal(files[0].packageHash, 'a'.repeat(64));
    assert.equal(files[1].storageKey, undefined, 'a stored sidecar of another person lends no key');
    assert.deepEqual(officeFilesOf(files, 'me').map((f) => f.name), ['report.docx']);
});

test('the cards of stored versions make the name find its latest version; version 1 is the upload', () => {
    const files = collectChatFiles([
        { role: 'user', attachments: [upload('me')] },
        { role: 'assistant', content: 'done', files: [card(2)] },
        { role: 'assistant', content: 'again', files: [card(3), card(9, 'someone-else')] },
    ], 'me');
    const office = officeFilesOf(files, 'me');
    assert.deepEqual(office.map((f) => f.version), [1, 2, 3], 'another person\'s card is not a file of this chat');
    const latest = /** @type {any} */ (resolveOfficeFile({ name: 'REPORT.docx' }, office));
    assert.equal(latest.file.version, 3);
    assert.deepEqual(latest.file.derivedFrom, { name: 'report.docx', version: 2 });
    const first = /** @type {any} */ (resolveOfficeFile({ name: 'report.docx', version: 1 }, office));
    assert.equal(first.file.storageKey, 'users/me/uploads/upload_1_report.docx');
    assert.match(/** @type {any} */ (resolveOfficeFile({ name: 'report.docx', version: 7 }, office)).error, /versions are: 1, 2, 3/);
    assert.match(/** @type {any} */ (resolveOfficeFile({ name: 'other.docx' }, office)).error, /no file called "other\.docx"/);
    assert.equal(files[files.length - 1].text, files[0].text, 'a version keeps the text the upload was read as');
});

test('without a name, the only file is meant; with several, the model is asked to say which', () => {
    const one = officeFilesOf(collectChatFiles([{ role: 'user', attachments: [upload('me')] }], 'me'), 'me');
    assert.equal(/** @type {any} */ (resolveOfficeFile(undefined, one)).file.name, 'report.docx');
    const two = [...one, { ...one[0], name: 'plan.pdf', kind: /** @type {const} */ ('pdf') }];
    assert.match(/** @type {any} */ (resolveOfficeFile({}, two)).error, /Say which file: this conversation has "report\.docx", "plan\.pdf"/);
    assert.match(/** @type {any} */ (resolveOfficeFile({}, [])).error, /nothing to open/);
    assert.equal(/** @type {any} */ (resolveOfficeFile({}, two, 'plan.pdf')).file.name, 'plan.pdf', 'the file selected in the panel this turn');
    const picture = [...one, { ...one[0], name: 'logo.png', kind: /** @type {const} */ ('image') }];
    assert.equal(/** @type {any} */ (resolveOfficeFile({}, picture)).file.name, 'report.docx', 'a picture beside the only document does not make the call ambiguous');
    assert.equal(/** @type {any} */ (resolveOfficeFile({ name: 'logo.png' }, picture)).file.name, 'logo.png');
});

test('the list of files says a file is kept and which version is the latest', () => {
    const manifest = filesManifest(collectChatFiles([
        { role: 'user', attachments: [upload('me')] },
        { role: 'assistant', content: 'done', files: [card(2)] },
    ], 'me'));
    assert.match(manifest, /- report\.docx \(document, 17 characters\): readable with read_file\..* Latest version: 2, changed in this chat \(office_inspect reads it; read_file gives the text of the upload\)\. Version 1 is the person's original\. /);
});

test('the names that offer the tools, by ending or type', () => {
    for (const name of ['a.docx', 'a.XLSM', 'a.pptx', 'a.pdf']) assert.ok(isOfficeCandidateName(name), name);
    assert.ok(isOfficeCandidateName('scan', 'application/pdf'));
    assert.ok(!isOfficeCandidateName('photo.jpg', 'image/jpeg'), 'a picture alone does not offer the tools');
    assert.ok(!isOfficeCandidateName('a.odt', 'application/vnd.oasis.opendocument.text'));
});

test('what the model reads about a library file names no place in English (it copies it into a Dutch answer)', () => {
    const { libraryFileKey } = require('../../stores/document/libraryFileKeys.mts');
    const { COPIED_NOTE, stayedVersionNote } = require('./fileVersionWriter.mts');
    const { NOT_SHARED } = require('./aiDocumentScope');
    const key = libraryFileKey('me', 'doc-1', 3, 'docx');
    const manifest = filesManifest(collectChatFiles([
        { role: 'assistant', content: 'x', files: [{ kind: 'word', name: 'Brief.docx', url: '/u', source: 'library_file', documentId: 'doc-1', officeOf: { name: 'Brief.docx', version: 3, storageKey: key, format: 'docx', library: { documentId: 'doc-1' } } }] },
    ], 'me'));
    assert.match(manifest, /Brief\.docx/);
    assert.match(stayedVersionNote(4), /Version 4 stays/);
    for (const text of [manifest, COPIED_NOTE, stayedVersionNote(4), NOT_SHARED]) assert.doesNotMatch(text, /Documents/, text);
});

test('a deck built before cards named their version (a card with only name and url) is version 1 of the conversation, own prefix only', () => {
    const plain = (/** @type {string} */ owner, /** @type {string} */ name) => ({ kind: 'presentation', name, url: `/api/storage/file/users/${owner}/documents/1764_${encodeURIComponent(name)}?v=1` });
    const stored = [{ role: 'assistant', files: [plain('me', 'Nova Kwartaal.pptx'), plain('someone-else', 'Theirs.pptx'), { name: 'notes.txt', url: '/api/storage/file/users/me/documents/notes.txt' }] }];
    const office = officeFilesOf(collectChatFiles(stored, 'me'), 'me');
    assert.deepEqual(office.map((f) => [f.name, f.version, f.storageKey]), [['Nova Kwartaal.pptx', 1, 'users/me/documents/1764_Nova Kwartaal.pptx']]);
    const later = [...stored, { role: 'assistant', files: [{ ...plain('me', 'Nova Kwartaal.pptx'), officeOf: { name: 'Nova Kwartaal.pptx', version: 2, storageKey: 'users/me/documents/v2_Nova.pptx', format: 'pptx' } }] }];
    assert.deepEqual(officeFilesOf(collectChatFiles(later, 'me'), 'me').map((f) => f.version), [1, 2], 'a card with officeOf is still read as its own version');
});
