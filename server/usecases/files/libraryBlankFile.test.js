'use strict';

/**
 * "New" → Word, Excel or PowerPoint: an empty file in Documents and the regular chat it opens in, made together; the
 * file stays out of the list until its first change, and one left untouched (its chat got no message of its person)
 * goes again, with that empty chat: when its person leaves the chat, or at their next new file.
 *
 * Run: cd server && node --test usecases/files/libraryBlankFile.test.js
 */

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { abandonBlankFile, createBlankFile } = require('./libraryBlankFile.mts');

function fakes({ untouched = [], mayAdd = true } = {}) {
    const did = [];
    const deps = {
        files: {
            addFile: async (input) => { did.push(['add', input.title, input.origin.kind, input.versions[0].format, input.versions[0].meta.by, input.projectId ?? null]); return { id: 'doc-new', name: input.title }; },
            holdBlank: async (id, owner, conversationId) => { did.push(['hold', id, owner, conversationId]); },
            untouchedBlanks: async (owner) => (owner === 'ann' ? untouched : []),
            archiveBlank: async (id, owner) => { did.push(['archive', id, owner]); return true; },
        },
        build: async (kind, ctx) => { did.push(['build', kind, ctx.title, ctx.sheetName]); return Buffer.from('PK'); },
        ask: async (input) => { did.push(['chat', input.documentId]); return { conversationId: 'conv-new', card: { name: 'x' }, message: {} }; },
        mayAddToProject: async () => mayAdd,
        deleteForGood: async (id, owner) => { did.push(['delete', id, owner]); return 'deleted'; },
        deleteConversation: async (id, owner) => { did.push(['drop-chat', id, owner]); return true; },
    };
    return { deps, did };
}

test('makes the empty file of its kind, in the person\'s words, and the chat it opens in; the file waits out of the list', async () => {
    const { deps, did } = fakes({ untouched: [{ documentId: 'old', conversationId: 'conv-old' }] });
    const made = await createBlankFile({ userId: 'ann', orgId: 'o1', kind: 'excel', name: 'Naamloos rekenblad', sheetName: 'Blad1' }, deps);
    assert.deepEqual([made.document.id, made.conversationId], ['doc-new', 'conv-new']);
    assert.deepEqual(did, [
        ['archive', 'old', 'ann'], ['delete', 'old', 'ann'], ['drop-chat', 'conv-old', 'ann'],
        ['build', 'excel', 'Naamloos rekenblad', 'Blad1'],
        ['add', 'Naamloos rekenblad.xlsx', 'blank', 'xlsx', 'blank', null],
        ['chat', 'doc-new'],
        ['hold', 'doc-new', 'ann', 'conv-new'],
    ], 'an earlier one left untouched goes first; then the file, its chat, and it is held out of the list');
});

test('in a project only for its editors', async () => {
    const { deps, did } = fakes({ mayAdd: false });
    await assert.rejects(createBlankFile({ userId: 'ann', orgId: 'o1', kind: 'word', name: 'Naamloos document', sheetName: 'Blad1', projectId: 'p1' }, deps), (e) => e.status === 403 && e.code === 'project_role');
    assert.deepEqual(did, []);
    const ok = fakes();
    await createBlankFile({ userId: 'ann', orgId: 'o1', kind: 'word', name: 'Naamloos document.docx', sheetName: 'Blad1', projectId: 'p1' }, ok.deps);
    assert.deepEqual(ok.did.find((d) => d[0] === 'add'), ['add', 'Naamloos document.docx', 'blank', 'docx', 'blank', 'p1']);
});

test('leaving its chat without a word removes an untouched file and that chat; anything else stays', async () => {
    const { deps, did } = fakes({ untouched: [{ documentId: 'doc-new', conversationId: 'conv-new' }] });
    assert.equal(await abandonBlankFile({ userId: 'ann', documentId: 'doc-new' }, deps), true);
    assert.deepEqual(did, [['archive', 'doc-new', 'ann'], ['delete', 'doc-new', 'ann'], ['drop-chat', 'conv-new', 'ann']]);
    const other = fakes({ untouched: [{ documentId: 'doc-new', conversationId: 'conv-new' }] });
    assert.equal(await abandonBlankFile({ userId: 'ann', documentId: 'doc-changed' }, other.deps), false, 'changed, talked about, or not one of these');
    assert.equal(await abandonBlankFile({ userId: 'ben', documentId: 'doc-new' }, other.deps), false, 'never somebody else\'s');
    assert.deepEqual(other.did, []);
});
