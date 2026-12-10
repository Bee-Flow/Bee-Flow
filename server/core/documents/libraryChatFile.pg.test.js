'use strict';

/**
 * A library file put into a chat ("Ask Bee", usecases/files/libraryFileChat.mts) is a file of that chat like an
 * upload: a chat whose only file is the library card lists it as readable, read_file returns its text, office_inspect
 * opens it, and nothing tells the model the file was not kept. A newer version made elsewhere (Documents, another
 * chat) is the one the chat's tools open. A picture from Documents is looked at with view_image: its bytes are opened
 * for this turn only, never signed into a link and never copied into the chat. Against the real document store on PGlite, sealed under the owner's key
 * (testUtils/libraryFile.testkit.js), and the real office tools (testUtils/officeToolKit.js).
 *
 * Run: cd server && node --test core/documents/libraryChatFile.pg.test.js
 */

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { useLibraryFileKit } = require('../../testUtils/libraryFile.testkit');
const { officeKit } = require('../../testUtils/officeToolKit');
const { minimalDocx } = require('../../testUtils/minimalDocx');
const { askAboutLibraryFile } = require('../../usecases/files/libraryFileChat.mts');
const { executeReadFile } = require('./chatFileRead.mts');
const { offerChatFiles } = require('../../routes/ai/directChat/turnPhases');
const { currentLibraryVersions } = require('./libraryChatFiles.mts');
const { BUILTIN_TOOL_FAMILIES } = require('../tools/builtinToolFamilies');
const { logoPng } = require('../../testUtils/pictureFixtures');

const kit = useLibraryFileKit();
const office = officeKit({ userId: 'ann' });

/** "Ask Bee" on a new library file of ann's: the row the server puts into a new chat, as its only message. */
async function askedChat(lines, file = null) {
    const doc = await kit.addFile(file ?? { title: 'Kwartaal.docx', versions: [kit.version(await minimalDocx(lines))] });
    const rows = [];
    await askAboutLibraryFile({ documentId: doc.id, userId: 'ann' }, {
        files: kit.files, readMessages: async () => [], appendRow: async (_id, _user, row) => { rows.push(row); },
        createConversation: async () => 'chat-1', conversationTitle: async () => null, mayAddToProject: async () => false,
        storage: kit.storage, limits: { maxFileBytes: 0, maxVersions: 20 },
    });
    return { id: doc.id, history: rows };
}

/**
 * One direct-chat turn over that history: its files, its tools and its prompt (routes/ai/directChat/turnPhases.js).
 * `leftOut`: an edit or retry, the stored rows of the conversation its history leaves out.
 */
async function turnOver(history, vision = false, leftOut = null) {
    const turn = {
        resolvedHistory: history, chatFiles: [], filesOnDemand: true, directChatTools: [],
        volatileMessage: { role: 'system', content: 'Now: 10:00' }, adapter: { supportsVision: () => vision }, modelId: 'm',
        libraryCurrent: await currentLibraryVersions(history, 'ann', leftOut),
    };
    offerChatFiles(turn, 'ann');
    return turn;
}

test('a chat whose only file is a library card reads it: listed as readable, read_file gives its text, office_inspect opens it', async () => {
    kit.setTier('managed');
    const { history } = await askedChat(['Kwartaalcijfers 2025', 'De omzet steeg met acht procent.']);
    const turn = await turnOver(history);
    const prompt = turn.volatileMessage.content;
    assert.doesNotMatch(prompt, /could not be kept|\): unavailable/, 'the prompt never says the file was not kept');
    assert.match(prompt, /- Kwartaal\.docx \(document\): readable with read_file\./);
    assert.ok(turn.directChatTools.some((t) => t.function.name === 'read_file'));
    assert.ok(turn.directChatTools.some((t) => t.function.name === 'office_inspect'));

    const read = await executeReadFile({ name: 'Kwartaal.docx' }, turn.chatFiles, { userId: 'ann' });
    assert.equal(read.error, undefined, read.error);
    assert.match(read.text, /De omzet steeg met acht procent/);

    const inspected = await office.inspect({ userId: 'ann', chatFiles: turn.chatFiles, officeFiles: null }, { file: { name: 'Kwartaal.docx' }, view: 'outline' });
    assert.equal(inspected.error, undefined, inspected.error);
    assert.match(JSON.stringify(inspected), /Kwartaalcijfers 2025/);
});

test('a version made elsewhere since the card is the one the chat opens', async () => {
    kit.setTier('managed');
    const { id, history } = await askedChat(['Eerste versie']);
    await kit.files.addVersion(id, 'ann', { bytes: await minimalDocx(['Tweede versie uit Documenten']), format: 'docx', meta: { by: 'edit', conversationId: 'other-chat' }, maxVersions: 20 });
    const turn = await turnOver(history);
    assert.match(turn.volatileMessage.content, /version 2/i, 'the prompt names the current version');
    const read = await executeReadFile({ name: 'Kwartaal.docx' }, turn.chatFiles, { userId: 'ann' });
    assert.match(read.text, /Tweede versie uit Documenten/);
    const inspected = await office.inspect({ userId: 'ann', chatFiles: turn.chatFiles, officeFiles: null }, { file: { name: 'Kwartaal.docx' }, view: 'outline' });
    assert.match(JSON.stringify(inspected), /Tweede versie/);
    const first = await office.inspect({ userId: 'ann', chatFiles: turn.chatFiles, officeFiles: null }, { file: { name: 'Kwartaal.docx', version: 1 }, view: 'outline' });
    assert.match(JSON.stringify(first), /Eerste versie/, 'an earlier version is still asked for by its number');
});

test('somebody who may not read the library file gets no newer version and no text', async () => {
    kit.setTier('managed');
    const { history } = await askedChat(['Alleen voor ann']);
    const current = await currentLibraryVersions(history, 'eve');
    assert.equal(current.size, 0);
    const read = await executeReadFile({ name: 'Kwartaal.docx' }, (await turnOver(history)).chatFiles, { userId: 'eve' });
    assert.ok(read.error, 'nothing for another reader');
    assert.doesNotMatch(JSON.stringify(read), /Alleen voor ann/);
});

test('a picture from Documents is looked at with view_image: opened for this turn, never a link, never a copy', async () => {
    kit.setTier('managed');
    const picture = await logoPng(64, 48);
    const objectsBefore = kit.storage.objects.size;
    const { history } = await askedChat(null, { title: 'Logo.png', versions: [kit.version(picture, 'png')] });
    assert.equal(kit.storage.objects.size, objectsBefore + 1, 'only the library file\'s own (sealed) bytes are stored');
    const turn = await turnOver(history, true);
    assert.match(turn.volatileMessage.content, /- Logo\.png \(image\): readable with view_image\./);
    assert.ok(turn.directChatTools.some((t) => t.function.name === 'view_image'));
    const family = BUILTIN_TOOL_FAMILIES.find((f) => f.name === 'chat_files');
    const shown = [];
    const out = await family.execute('view_image', { name: 'Logo.png' }, { userId: 'ann', chatFiles: turn.chatFiles, onViewImage: (part, name) => shown.push([part, name]) });
    assert.equal(out.error, undefined, out.error);
    assert.equal(shown.length, 1);
    assert.match(shown[0][0].image_url.url, /^data:image\//, 'the picture itself, for this turn; no signed link to a sealed file');
    const other = await family.execute('view_image', { name: 'Logo.png' }, { userId: 'eve', chatFiles: turn.chatFiles, onViewImage: () => assert.fail('nothing for another reader') });
    assert.ok(other.error);
});

test('a new file named by its first change keeps one name in the chat and in Documents, and reads back what was written', async () => {
    kit.setTier('managed');
    const { createOfficeTurnFiles } = require('./officeFileVersions.mts');
    const doc = await kit.addFile({ title: 'Naamloos document.docx', versions: [kit.version(await minimalDocx(['Leeg']), 'docx', { by: 'blank' })] });
    const rows = [];
    // As New does it (usecases/files/libraryBlankFile.mts): the chat first, then the file is marked as new.
    await askAboutLibraryFile({ documentId: doc.id, userId: 'ann', conversationId: 'chat-1' }, {
        files: kit.files, readMessages: async () => [], appendRow: async (_id, _user, row) => { rows.push(row); },
        createConversation: async () => 'chat-1', conversationTitle: async () => null, mayAddToProject: async () => false,
        storage: kit.storage, limits: { maxFileBytes: 0, maxVersions: 20 },
    });
    await kit.files.holdBlank(doc.id, 'ann', 'chat-1');
    const turn = await turnOver(rows);
    const t = { userId: 'ann', conversationId: 'chat-1', chatFiles: turn.chatFiles, officeFiles: createOfficeTurnFiles(() => []), cards: [] };
    const out = await office.edit(t, { file: { name: 'Naamloos document.docx' }, saveAs: 'memo-nieuwe-vakantieregel', operations: [{ op: 'replace_text', find: 'Leeg', replace: 'Iedereen krijgt er een vakantiedag bij.' }] });
    assert.equal(out.error, undefined, out.error);
    const listed = (await kit.store.getDocument(doc.id, 'ann')).name;
    assert.equal(listed, 'Memo nieuwe vakantieregel.docx', 'a readable name, with spaces, in Documents');
    assert.equal(out.file.name, listed, 'the same name on the chat\'s card');

    // Later in the same turn the file is read by its new name and by its old one: both give what was written.
    for (const name of [listed, 'Naamloos document.docx']) {
        const inspected = await office.inspect(t, { file: { name }, view: 'outline' });
        assert.equal(inspected.error, undefined, `${name}: ${inspected.error}`);
        assert.match(JSON.stringify(inspected), /vakantiedag/, name);
        const family = BUILTIN_TOOL_FAMILIES.find((f) => f.name === 'chat_files');
        const read = await family.execute('read_file', { name }, { userId: 'ann', chatFiles: t.chatFiles, officeFiles: t.officeFiles });
        assert.equal(read.error, undefined, `${name}: ${read.error}`);
        assert.match(read.text, /vakantiedag/, `read_file ${name}`);
    }

    // Without a name it is the one file of the chat, not two names to choose between.
    const unnamed = await office.inspect(t, { view: 'outline' });
    assert.equal(unnamed.error, undefined, unnamed.error);
    assert.match(JSON.stringify(unnamed), /vakantiedag/);

    // A later change keeps the name in both places, whatever name the model gives it.
    const again = await office.edit(t, { file: { name: listed }, saveAs: 'Memo nieuwe vakantieregel 2027', operations: [{ op: 'replace_text', find: 'vakantiedag', replace: 'extra vakantiedag' }] });
    assert.equal(again.error, undefined, again.error);
    assert.equal(again.file.name, (await kit.store.getDocument(doc.id, 'ann')).name);
});

test('a retried turn starts from the version its kept history names: the change the left-out answer made lands once', async () => {
    kit.setTier('managed');
    const { createOfficeTurnFiles } = require('./officeFileVersions.mts');
    const { id, history } = await askedChat(['Omzet']);
    const edit = async (turn, replace) => {
        const t = { userId: 'ann', conversationId: 'chat-1', chatFiles: turn.chatFiles, officeFiles: createOfficeTurnFiles(() => []), cards: [] };
        t.officeFiles.retryHeadKey = (documentId, sourceKey) => {
            const current = turn.libraryCurrent.get(documentId);
            return current?.storageKey === sourceKey ? current.retryHeadKey : undefined;
        };
        const out = await office.edit(t, { file: { name: 'Kwartaal.docx' }, operations: [{ op: 'replace_text', find: 'Omzet', replace }] });
        assert.equal(out.error, undefined, out.error);
        return out.file;
    };
    const firstAnswer = { role: 'assistant', content: 'Aangepast.', files: [await edit(await turnOver(history), 'Omzet stijgt')] };

    // The retry: the client's history ends before that answer, which the save of the turn leaves out.
    const retried = await edit(await turnOver(history, false, { conversationId: 'chat-1', rows: [firstAnswer] }), 'Omzet daalt');
    assert.equal(retried.officeOf.version, 3, 'a version of its own; the left-out one stays in Documents');
    const after = await turnOver([...history, { role: 'assistant', content: 'Aangepast.', files: [retried] }]);
    const inspected = JSON.stringify(await office.inspect({ userId: 'ann', chatFiles: after.chatFiles, officeFiles: null }, { file: { name: 'Kwartaal.docx' }, view: 'outline' }));
    assert.match(inspected, /"Omzet daalt"/, 'made from version 1: the left-out change is not in it');

    // Kept: a turn whose history names the newest version goes on from it.
    const next = await turnOver([...history, { role: 'assistant', content: 'Aangepast.', files: [retried] }], false, { conversationId: 'chat-1', rows: [firstAnswer] });
    assert.match(next.volatileMessage.content, /version 3/i);

    // A version somebody else made since is never passed over.
    await kit.files.addVersion(id, 'ann', { bytes: await minimalDocx(['Uit Documenten']), format: 'docx', meta: { by: 'edit', conversationId: 'other-chat' }, maxVersions: 20 });
    const later = await turnOver(history, false, { conversationId: 'chat-1', rows: [{ role: 'assistant', files: [retried] }] });
    assert.match(later.volatileMessage.content, /version 4/i);
});
