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
