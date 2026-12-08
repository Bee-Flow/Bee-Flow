/**
 * The person's Word templates in the chat's template tools (templateFillWord.mts, through templateFillTools.mts):
 * listed under the same tool names as the other templates, started without making anything, and finished into a
 * real .docx that comes back as a file card: version 1 of a file of this conversation.
 *
 * Run: cd server && node --require ./testUtils/registerFeatures.js --test integrations/templateFillWord.test.js
 */
'use strict';

process.env.NODE_ENV = 'test';

const test = require('node:test');
const assert = require('node:assert/strict');
const { minimalDocx, docxText } = require('../testUtils/minimalDocx');
const { makeTemplateFillHandlers } = require('./templateFillTools.mts');
const { fillWordFile } = require('../core/documents/wordTemplateFill.mts');

const PARAMS = ['klant', '#regels', 'omschrijving', '/regels', '#spoed', '/spoed'];

const templateDocx = () => minimalDocx(['Voor {{klant}}', '{{#regels}}', '- {{omschrijving}}', '{{/regels}}', '{{#spoed}}', 'Met spoed.', '{{/spoed}}']);

/** Alice's one Word template; files kept in memory under her own prefix. */
function wordSource({ allowed = true } = {}) {
    const kept = [];
    const rendered = [];
    return {
        kept, rendered,
        allowed: async (userId) => allowed && userId === 'alice',
        list: async (userId) => (userId === 'alice' ? [{ id: 'w1', name: 'Opdrachtbevestiging', description: 'Voor nieuwe klanten', fileName: 'Opdracht.docx', storageKey: 'users/alice/templates/o.docx', parameters: PARAMS, instructions: 'Formeel' }] : []),
        get: async (id, userId) => (id === 'w1' && userId === 'alice' ? (await wordSource().list('alice'))[0] : null),
        render: async (template, values) => {
            rendered.push(values);
            return { buffer: fillWordFile(await templateDocx(), values), fileName: 'Opdracht_filled.docx', contentType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' };
        },
        keep: async (userId, buffer, fileName) => {
            kept.push({ userId, buffer, fileName });
            return { url: `/api/storage/file/users/${userId}/documents/1_${fileName}` };
        },
    };
}

const emptyStore = { getDocument: async () => null, listDocuments: async () => [], createDocument: async () => { throw new Error('nothing is made'); }, updateDocument: async () => null };

function setup(options) {
    const word = wordSource(options);
    const handlers = makeTemplateFillHandlers({ store: emptyStore, starters: async () => [], word });
    const ctx = { documentScope: { has: () => false, add() {}, markCreated() {} }, conversationId: 'c1', userId: 'alice', chatFiles: [], officeFiles: null };
    return { word, handlers, ctx };
}

test('document_templates_list names a Word template with the others: word:<id>, docType word, its field count', async () => {
    const { handlers, ctx } = setup();
    const out = await handlers.document_templates_list({ query: 'opdracht' }, ctx, 'alice');
    assert.deepEqual(out.templates, [{ templateId: 'word:w1', name: 'Opdrachtbevestiging', docType: 'word', fieldCount: 3, requiredCount: 0, description: 'Voor nieuwe klanten' }]);
    assert.deepEqual((await handlers.document_templates_list({ query: 'factuur' }, ctx, 'alice')).templates, []);
});

test('a person without the Word-templates beta feature is offered none, and a word: id is the same "not found"', async () => {
    const { handlers, ctx, word } = setup({ allowed: false });
    assert.deepEqual((await handlers.document_templates_list({}, ctx, 'alice')).templates, []);
    assert.match((await handlers.template_fill_start({ templateId: 'word:w1' }, ctx, 'alice')).error, /Template not found/);
    assert.match((await handlers.template_fill_finish({ templateId: 'word:w1', values: { klant: 'x' } }, ctx, 'alice')).error, /Template not found/);
    assert.deepEqual(word.rendered, []);
});

test('a project\'s team chat is not offered a Word template: its file would be one person\'s', async () => {
    const { handlers, ctx } = setup();
    const team = { ...ctx, project: { id: 'p1' } };
    assert.deepEqual((await handlers.document_templates_list({}, team, 'alice')).templates, []);
    assert.match((await handlers.template_fill_start({ templateId: 'word:w1' }, team, 'alice')).error, /Template not found/);
    assert.match((await handlers.template_fill_finish({ templateId: 'word:w1', values: {} }, team, 'alice')).error, /Template not found/);
});

test('template_fill_start on a Word template answers its fields and instructions and makes nothing', async () => {
    const { handlers, ctx } = setup();
    const out = await handlers.template_fill_start({ templateId: 'word:w1' }, ctx, 'alice');
    assert.equal(out.output, 'docx');
    assert.equal(out.instructions, 'Formeel');
    assert.deepEqual(out.fields.map((f) => [f.kind, f.key]), [['text', 'klant'], ['list', 'regels'], ['yesno', 'spoed']]);
    assert.match(out.message, /template_fill_finish with templateId and values/);
    assert.match(out.message, /use every value the conversation already states and ask the user in the chat only for the ones still missing/);
    assert.equal(out.documentId, undefined, 'no document: the chat shows no form for it');
});

test('another person\'s Word template is the same "not found"', async () => {
    const { handlers, ctx } = setup();
    assert.match((await handlers.template_fill_start({ templateId: 'word:w1' }, ctx, 'bob')).error, /Template not found/);
    assert.match((await handlers.template_fill_finish({ templateId: 'word:w1', values: { klant: 'x' } }, ctx, 'bob')).error, /Template not found/);
});

test('template_fill_finish fills a real .docx and hands it back as a file card, version 1 of a file of this chat', async () => {
    const { handlers, ctx, word } = setup();
    const values = { klant: 'Bakker', regels: [{ omschrijving: 'Advies' }, { omschrijving: 'Aangifte' }], spoed: true };
    const out = await handlers.template_fill_finish({ templateId: 'word:w1', values }, ctx, 'alice');
    assert.equal(out.success, true, JSON.stringify(out));
    assert.deepEqual(word.rendered, [values]);
    assert.equal(word.kept[0].userId, 'alice');
    assert.deepEqual(out.file, {
        kind: 'word', name: 'Opdracht_filled.docx', url: '/api/storage/file/users/alice/documents/1_Opdracht_filled.docx', size: word.kept[0].buffer.length,
        mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', source: 'template_fill_finish',
        officeOf: { name: 'Opdracht_filled.docx', version: 1, storageKey: 'users/alice/documents/1_Opdracht_filled.docx', format: 'docx' },
    });
    const { text } = await docxText(word.kept[0].buffer);
    assert.match(text, /Voor Bakker/);
    assert.match(text, /- Advies/);
    assert.match(text, /- Aangifte/);
    assert.match(text, /Met spoed\./);
    assert.doesNotMatch(text, /\{\{/);
});

test('values that are no object, or still masked by the Privacy Shield, fill nothing in', async () => {
    const { handlers, ctx, word } = setup();
    assert.match((await handlers.template_fill_finish({ templateId: 'word:w1', values: ['a'] }, ctx, 'alice')).error, /object of at most/);
    assert.match((await handlers.template_fill_finish({ templateId: 'word:w1', values: { klant: '[person_1]' } }, ctx, 'alice')).error, /Privacy Shield/);
    assert.deepEqual(word.rendered, []);
    assert.deepEqual(word.kept, []);
});

test('filling the same template twice gives two files of their own: the first is not replaced, nor the second a version of it', async () => {
    const { createOfficeTurnFiles } = require('../core/documents/officeFileVersions.mts');
    const { collectChatFiles } = require('../core/documents/chatFiles.mts');
    const { addGeneratedFile } = require('../core/agentRuntime/generatedFiles.mts');
    const { handlers, ctx, word } = setup();
    let stamp = 0;
    word.keep = async (userId, buffer, fileName) => ({ url: `/api/storage/file/users/${userId}/documents/${++stamp}_${fileName}` });
    const turn = { ...ctx, officeFiles: createOfficeTurnFiles() };
    const a = await handlers.template_fill_finish({ templateId: 'word:w1', values: { klant: 'Jansen' } }, turn, 'alice');
    const b = await handlers.template_fill_finish({ templateId: 'word:w1', values: { klant: 'De Vries' } }, turn, 'alice');
    assert.deepEqual([a.file.name, b.file.name], ['Opdracht_filled.docx', 'Opdracht_filled (2).docx']);
    assert.deepEqual([a.file.officeOf.version, b.file.officeOf.version], [1, 1]);
    assert.match(b.message, /"Opdracht_filled \(2\)\.docx"/);
    assert.equal(b.filename, 'Opdracht_filled (2).docx');
    const cards = [];
    assert.equal(addGeneratedFile(cards, a.file), null);
    assert.equal(addGeneratedFile(cards, b.file), null, 'the first card stays under the reply');
    // A later turn: a third fill is a file of its own too, not version 2 of an earlier letter.
    const later = { ...ctx, chatFiles: collectChatFiles([{ role: 'assistant', content: 'done', files: cards }], 'alice'), officeFiles: createOfficeTurnFiles() };
    const c = await handlers.template_fill_finish({ templateId: 'word:w1', values: { klant: 'Bakker' } }, later, 'alice');
    assert.equal(c.file.name, 'Opdracht_filled (3).docx');
    assert.equal(c.file.officeOf.version, 1);
});
