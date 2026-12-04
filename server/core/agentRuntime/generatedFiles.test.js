// @typecheck
/**
 * The files a turn built (./generatedFiles.mts): the same file built again takes the earlier card's place, the
 * client is told which one, and the earlier library copy is archived.
 *
 * Run: cd server && node --test core/agentRuntime/generatedFiles.test.js
 */

'use strict';

const test = require('node:test');
const assert = require('node:assert');
const { addGeneratedFile, recordGeneratedFile } = require('./generatedFiles.mts');

const deck = (/** @type {Record<string, unknown>} */ over = {}) => ({ kind: 'presentation', name: 'deck.pptx', source: 'create_presentation', ...over });

test('the same tool building the same file again replaces the earlier card; anything else is added', () => {
    /** @type {import('./generatedFiles.mts').GeneratedFile[]} */
    const files = [];
    assert.strictEqual(addGeneratedFile(files, deck({ url: '/f/1' })), null);
    assert.strictEqual(addGeneratedFile(files, { name: 'deck.pptx', source: 'create_word_document', url: '/f/2' }), null, 'another tool');
    assert.strictEqual(addGeneratedFile(files, deck({ name: 'other.pptx', url: '/f/3' })), null, 'another name');
    assert.deepStrictEqual(addGeneratedFile(files, deck({ url: '/f/4' })), deck({ url: '/f/1' }));
    assert.deepStrictEqual(files.map((f) => f.url), ['/f/2', '/f/3', '/f/4']);
    assert.strictEqual(addGeneratedFile(files, { url: '/f/5' }), null, 'a file without a name or a tool is never taken for another');
});

test('the client hears which card is replaced, and the earlier library copy is archived for its owner', async () => {
    /** @type {import('./generatedFiles.mts').GeneratedFile[]} */
    const files = [];
    /** @type {[string, any][]} */
    const sent = [];
    const send = (/** @type {string} */ event, /** @type {unknown} */ data) => { sent.push([event, data]); };
    /** @type {[string, string][]} */
    const archived = [];
    const archive = async (/** @type {string} */ id, /** @type {string} */ userId) => { archived.push([id, userId]); };
    recordGeneratedFile(files, deck({ url: '/f/1', documentId: 'doc-1' }), send, 'u1', archive);
    recordGeneratedFile(files, deck({ url: '/f/2', documentId: 'doc-2' }), send, 'u1', archive);
    await new Promise((resolve) => setImmediate(resolve));
    assert.deepStrictEqual(sent.map(([, d]) => d.replaces), [undefined, '/f/1']);
    assert.strictEqual(files.length, 1);
    assert.strictEqual(files[0].replaces, undefined, 'what is stored with the message carries no `replaces`');
    assert.deepStrictEqual(archived, [['doc-1', 'u1']]);
});

test('a card of a Documents file the person has is never archived when another card takes its place', async () => {
    const { showCard } = require('../../integrations/showFileTool.mts');
    const { versionCard } = require('../documents/officeFileVersions.mts');
    const storage = { buildProxyUrl: (/** @type {string} */ k) => `/api/storage/proxy/${k}` };
    const lib = showCard({ name: 'Report.docx', version: 3, storageKey: 'users/owner1/library/doc-1/v3-abc.docx', format: 'docx', kind: 'office' }, storage);
    const upload = showCard({ name: 'Report.docx', version: 1, storageKey: 'users/owner1/uploads/x.docx', format: 'docx', kind: 'office' }, storage);
    const edited = versionCard({
        name: 'Report.docx', version: 4, derivedFrom: { name: 'Report.docx', version: 3 }, key: 'users/owner1/library/doc-1/v4-def.docx',
        url: '/api/studio-documents/doc-1/file/4', format: 'docx', bytes: Buffer.from('x'), library: { documentId: 'doc-1' },
    });
    const copy = versionCard({
        name: 'Report.docx', version: 5, derivedFrom: { name: 'Report.docx', version: 4 }, key: 'users/owner1/documents/y.docx',
        url: '/api/storage/proxy/users/owner1/documents/y.docx', format: 'docx', bytes: Buffer.from('y'),
    });
    /** @type {string[]} */
    const archived = [];
    const archive = async (/** @type {string} */ id) => { archived.push(id); };
    /** @type {import('./generatedFiles.mts').GeneratedFile[]} */
    const files = [];
    recordGeneratedFile(files, lib, () => {}, 'owner1', archive);
    recordGeneratedFile(files, upload, () => {}, 'owner1', archive);
    recordGeneratedFile(files, edited, () => {}, 'owner1', archive);
    recordGeneratedFile(files, copy, () => {}, 'owner1', archive);
    await new Promise((resolve) => setTimeout(resolve, 20));
    assert.deepStrictEqual(archived, []);
});
