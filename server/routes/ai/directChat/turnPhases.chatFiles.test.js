/**
 * A direct-chat turn with earlier files: on a model that takes tools it offers
 * read_file (and view_image when the model sees images) and lists the files
 * once in the volatile system block; a model without tools gets neither (it
 * keeps the replay). The agent path makes the same choice (turnPrepare).
 *
 * Run: cd server && node --test routes/ai/directChat/turnPhases.chatFiles.test.js
 */

const test = require('node:test');
const assert = require('node:assert');

process.env.NODE_ENV = 'test';

const { offerChatFiles, filesOnDemandFor } = require('./turnPhases');
const agentPrepare = require('../../../core/agentRuntime/chatStream/turnPrepare');

const history = () => [
    { role: 'user', content: 'kijk', attachments: [
        { name: 'Contract.pdf', type: 'application/pdf', extractedText: '[Contract.pdf]\n---\n[Page 1]\nService agreement\n---', read: { state: 'read', pages: 30 } },
        { name: 'photo.png', type: 'image/png', storageKey: 'users/me/images/p.png' },
    ] },
    { role: 'assistant', content: 'ok' },
];

function turnWith({ filesOnDemand = true, vision = true } = {}) {
    return {
        resolvedHistory: history(), chatFiles: [], filesOnDemand,
        directChatTools: [{ function: { name: 'web_search' } }],
        volatileMessage: { role: 'system', content: 'Now: 10:00' },
        adapter: { supportsVision: () => vision }, modelId: 'm',
    };
}

const names = (/** @type {{ directChatTools: Array<{ function?: { name?: string } }> }} */ turn) => turn.directChatTools.map(t => t.function?.name);

test('on demand: the file tools and the list of files', () => {
    const turn = turnWith();
    offerChatFiles(turn, 'me');
    assert.deepStrictEqual(names(turn), ['web_search', 'read_file', 'view_image']);
    assert.match(turn.volatileMessage.content, /^Now: 10:00\n\nFiles in this conversation/);
    assert.match(turn.volatileMessage.content, /- Contract\.pdf \(PDF, 30 pages\): readable with read_file\. Starts: "Service agreement"/);
    assert.match(turn.volatileMessage.content, /- photo\.png \(image\): readable with view_image\./);
    offerChatFiles(turn, 'me');
    assert.deepStrictEqual(names(turn), ['web_search', 'read_file', 'view_image'], 'offered once');
});

test('a model that does not see images gets no view_image', () => {
    const turn = turnWith({ vision: false });
    offerChatFiles(turn, 'me');
    assert.deepStrictEqual(names(turn), ['web_search', 'read_file']);
});

test('a model without tools: no file tools, no list (it keeps the replay)', () => {
    const turn = turnWith({ filesOnDemand: false });
    offerChatFiles(turn, 'me');
    assert.deepStrictEqual(names(turn), ['web_search']);
    assert.strictEqual(turn.volatileMessage.content, 'Now: 10:00');
    assert.strictEqual(turn.chatFiles.length, 2, 'the files are still known to the turn');
});

test('which models read files on demand', () => {
    assert.strictEqual(filesOnDemandFor({ directChatTools: [], config: { providerType: 'openai' }, modelId: 'gpt-5' }), true);
    assert.strictEqual(filesOnDemandFor({ directChatTools: [], config: { providerType: 'eugpt' }, modelId: 'eugpt-auto' }), false);
    assert.strictEqual(filesOnDemandFor({ directChatTools: undefined, config: { providerType: 'openai' }, modelId: 'gpt-5' }), false);
});

test('agent chat: the same tools and list from the stored conversation', () => {
    const tools = [{ type: 'function', function: { name: 'kb_search' } }];
    const list = agentPrepare.offerChatFiles(tools, { messages: history() }, 'someone', { filesOnDemand: true, vision: false });
    assert.deepStrictEqual(tools.map(t => t.function?.name), ['kb_search', 'read_file']);
    assert.match(list, /Files in this conversation/);
    const none = [];
    assert.strictEqual(agentPrepare.offerChatFiles(none, { messages: history() }, 'someone', { filesOnDemand: false }), '');
    assert.deepStrictEqual(none, []);
});

test('an Office file or PDF whose original was kept, earlier or in this message, offers office_inspect, office_edit, show_file and undo_file_change', () => {
    const kept = turnWith();
    kept.resolvedHistory[0].attachments.push({ name: 'Budget.xlsx', type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', storageKey: 'users/me/uploads/b.xlsx', format: 'xlsx', extractedText: '[Spreadsheet]', read: { state: 'read' } });
    offerChatFiles(kept, 'me');
    assert.deepStrictEqual(names(kept), ['web_search', 'read_file', 'view_image', 'office_inspect', 'office_edit', 'show_file', 'undo_file_change', 'extract_file_images']);
    assert.match(kept.volatileMessage.content, /- Budget\.xlsx \(spreadsheet.*office_inspect and office_edit work on it\./);

    const attached = { ...turnWith(), attachments: [{ name: 'Offer.docx', type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' }] };
    offerChatFiles(attached, 'me');
    assert.ok(names(attached).includes('office_edit'), 'a file in this very message counts');

    const foreign = turnWith();
    foreign.resolvedHistory[0].attachments.push({ name: 'Theirs.docx', type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', storageKey: 'users/other/uploads/t.docx', format: 'docx', extractedText: 'x' });
    offerChatFiles(foreign, 'me');
    assert.ok(!names(foreign).includes('office_edit'), 'another person\'s file offers nothing');
});

test('an incognito turn is not offered the file tools that store a file: office_edit, undo_file_change, extract_file_images', () => {
    const turn = { ...turnWith(), incognito: true };
    turn.resolvedHistory[0].attachments.push({ name: 'Budget.xlsx', type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', storageKey: 'users/me/uploads/b.xlsx', format: 'xlsx', extractedText: '[Spreadsheet]', read: { state: 'read' } });
    offerChatFiles(turn, 'me');
    assert.deepStrictEqual(names(turn), ['web_search', 'read_file', 'view_image', 'office_inspect', 'show_file']);
});

test('a picture opened from Documents offers office_edit with the picture operations; a picture uploaded to the chat does not', () => {
    const { libraryFileKey } = require('../../../stores/document/libraryFileKeys.mts');
    const turn = turnWith();
    turn.resolvedHistory.push({ role: 'assistant', files: [{
        kind: 'image', name: 'Logo.png', url: '/api/studio-documents/doc-1/file/1', mimeType: 'image/png', source: 'library_file', documentId: 'doc-1',
        officeOf: { name: 'Logo.png', version: 1, storageKey: libraryFileKey('owner', 'doc-1', 1, 'png'), format: 'png', library: { documentId: 'doc-1' } },
    }] });
    offerChatFiles(turn, 'me');
    assert.ok(names(turn).includes('office_edit'));
    const edit = turn.directChatTools.find((t) => t.function?.name === 'office_edit');
    assert.match(edit.function.description, /grayscale/);
    assert.doesNotMatch(edit.function.description, /PowerPoint/);
    assert.match(turn.volatileMessage.content, /- Logo\.png \(image\): readable with view_image\. .*office_edit changes it as its next version/);

    const upload = turnWith();
    offerChatFiles(upload, 'me');
    assert.ok(!names(upload).includes('office_edit'));
});

test('a PDF of the conversation that was built from a document: that document is shared with the turn', () => {
    const { createDocumentScope } = require('../../../core/documents/aiDocumentScope');
    const source = '11111111-1111-4111-8111-111111111111';
    const other = '22222222-2222-4222-8222-222222222222';
    const pdf = 'Offerte (nieuwe opmaak).pdf';
    const turn = turnWith();
    turn.resolvedHistory = [
        // The row a file opened from Documents leaves (usecases/files/libraryFileChat.mts): its card names the document it was built from.
        { role: 'assistant', content: `The person's own file "${pdf}" (version 1) is part of this conversation. It was made from document ${source}. See also ${other}.`,
            files: [{ kind: 'pdf', name: pdf, officeOf: { name: pdf, version: 1, storageKey: 'users/me/documents/1_offerte.pdf', format: 'pdf', built: { documentId: source, fingerprint: 'f' } } }] },
    ];
    turn.documentScope = createDocumentScope({ history: turn.resolvedHistory, message: 'Maak de kop van pagina 2 gelijk aan pagina 1' });
    assert.strictEqual(turn.documentScope.has(source), false, 'the assistant row alone shares nothing');
    offerChatFiles(turn, 'me');
    assert.ok(turn.documentScope.has(source), 'document_read and document_edit reach it without the person pointing at it');
    assert.strictEqual(turn.documentScope.has(other), false, 'an id the assistant only wrote stays out');
});

test('a card under another person\'s storage key shares no document', () => {
    const { createDocumentScope } = require('../../../core/documents/aiDocumentScope');
    const source = '11111111-1111-4111-8111-111111111111';
    const turn = turnWith();
    turn.resolvedHistory = [{ role: 'assistant', content: 'x',
        files: [{ kind: 'pdf', name: 'a.pdf', officeOf: { name: 'a.pdf', version: 1, storageKey: 'users/someone-else/documents/a.pdf', format: 'pdf', built: { documentId: source, fingerprint: 'f' } } }] }];
    turn.documentScope = createDocumentScope({ history: turn.resolvedHistory, message: 'hi' });
    offerChatFiles(turn, 'me');
    assert.strictEqual(turn.documentScope.has(source), false);
});
