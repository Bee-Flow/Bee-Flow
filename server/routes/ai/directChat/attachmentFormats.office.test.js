// @typecheck
/**
 * An Office upload keeps a reference to its original for later turns, and its text
 * ends with a facts line that names nobody:
 *   - the sidecar of a .docx / .xlsm / .pptx carries storageKey (under the person's own
 *     prefix), format and packageHash; a PDF carries them too (format "pdf")
 *   - an OpenDocument file is read as text but keeps no key (it cannot be changed in place)
 *   - the facts line counts comments and tracked changes and says macros are kept,
 *     without the names of the people in the file
 *
 * Storage is an in-memory stand-in on the storage module; the parsers and the
 * metadata reader are real (OFFICE_EDIT_TIMEOUT_MS=0: on this thread).
 *
 * Run: cd server && node --test routes/ai/directChat/attachmentFormats.office.test.js
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const JSZip = require('jszip');

process.env.OFFICE_EDIT_TIMEOUT_MS = '0';
process.env.DOCUMENT_PARSE_TIMEOUT_MS = '0';

const configStore = require('../../../stores/configStore');
configStore.getConfig = async () => null;
const storageStore = require('../../../stores/storageStore');
/** @type {Map<string, Buffer>} */
const stored = new Map();
storageStore.isAvailable = () => true;
storageStore.uploadFile = async (k, buffer) => { stored.set(k, buffer); return undefined; };
storageStore.uploadSealedFile = async (k, buffer) => { stored.set(k, buffer); return { key: k }; };

const F = require('../../../testUtils/ooxmlFixtures');
const M = require('../../../testUtils/ooxmlMetaFixtures');
const { processAttachment } = require('./attachmentFormats');

function makeCtx() {
    /** @type {Array<Record<string, any>>} */
    const contentParts = [];
    /** @type {Array<Record<string, any>>} */
    const persistedAttachments = [];
    return {
        req: /** @type {any} */ ({}), send: () => {}, documentScope: undefined,
        userId: 'u1', orgId: 'o1', convId: 'c1', modelId: 'm1',
        adapter: { supportsVision: () => false },
        config: { apiKey: 'k', url: 'https://x/' }, shield: null, summaries: [],
        contentParts, persistedAttachments,
        /** @param {Record<string, unknown> & { name: string }} base @param {string} [fullText] */
        pushAttachment: async (base, fullText) => { persistedAttachments.push(fullText ? { ...base, extractedText: fullText } : base); },
        /** @param {string} text */
        scan: async (text) => text,
    };
}

const dataUrl = (/** @type {string} */ mime, /** @type {Buffer} */ bytes) => `data:${mime};base64,${bytes.toString('base64')}`;
const textOf = (/** @type {Array<Record<string, any>>} */ parts) => parts.filter(p => p.type === 'text').map(p => p.text).join('\n');
const DOCX = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';

test('a Word upload keeps its original by key, format and hash, and ends with a facts line without names', async () => {
    const ctx = makeCtx();
    const bytes = await M.docxWithPeople();
    await processAttachment({ name: 'review.docx', type: DOCX, content: dataUrl(DOCX, bytes) }, /** @type {any} */ (ctx));
    const side = ctx.persistedAttachments[0];
    assert.ok(String(side.storageKey).startsWith('users/u1/'), 'kept under the person\'s own prefix');
    assert.equal(side.format, 'docx');
    assert.equal(side.packageHash.length, 64);
    assert.deepEqual(stored.get(side.storageKey), bytes, 'the kept bytes are the upload itself');
    const text = textOf(ctx.contentParts);
    const facts = text.slice(text.indexOf('[File facts:'));
    assert.match(facts, /^\[File facts: Word document \(\.docx\); .*2 comments; .*tracked changes; track changes is on/);
    for (const name of ['Ada Example', 'Bob Sample']) assert.ok(!facts.includes(name), `${name} is not in the facts line`);
});

test('a macro-enabled workbook is read as a workbook, says its macros are kept, and keeps its key', async () => {
    const ctx = makeCtx();
    const mime = 'application/vnd.ms-excel.sheet.macroEnabled.12';
    const bytes = await F.withMacros(await F.exceljsXlsx(), 'xlsx');
    await processAttachment({ name: 'budget.xlsm', type: mime, content: dataUrl(mime, bytes) }, /** @type {any} */ (ctx));
    const text = textOf(ctx.contentParts);
    assert.ok(!text.includes('PK\u0003\u0004'), 'no raw zip bytes');
    assert.match(text, /\[File facts: Excel workbook with macros \(\.xlsm\); \d+ sheets?; contains macros \(kept as they are, never run\)/);
    assert.equal(ctx.persistedAttachments[0].format, 'xlsm');
});

test('a macro-enabled presentation goes through the deck reader', async () => {
    const ctx = makeCtx();
    const mime = 'application/vnd.ms-powerpoint.presentation.macroEnabled.12';
    await processAttachment({ name: 'deck.pptm', type: mime, content: dataUrl(mime, await F.withMacros(await F.pptxgenjsPptx(), 'pptx')) }, /** @type {any} */ (ctx));
    const text = textOf(ctx.contentParts);
    assert.match(text, /^\[Presentation: deck\.pptm\]/m);
    assert.match(text, /## Slide 1/);
    assert.equal(ctx.persistedAttachments[0].format, 'pptm');
});

test('an OpenDocument text is read, and keeps no key (it cannot be changed in place)', async () => {
    const zip = new JSZip();
    zip.file('mimetype', 'application/vnd.oasis.opendocument.text', { compression: 'STORE' });
    zip.file('content.xml', '<?xml version="1.0"?><office:document-content xmlns:office="urn:oasis:names:tc:opendocument:xmlns:office:1.0" xmlns:text="urn:oasis:names:tc:opendocument:xmlns:text:1.0"><office:body><office:text><text:p>Opening hours</text:p></office:text></office:body></office:document-content>');
    const bytes = Buffer.from(await zip.generateAsync({ type: 'nodebuffer' }));
    const ctx = makeCtx();
    const mime = 'application/vnd.oasis.opendocument.text';
    await processAttachment({ name: 'hours.odt', type: mime, content: dataUrl(mime, bytes) }, /** @type {any} */ (ctx));
    assert.match(textOf(ctx.contentParts), /Opening hours/);
    assert.equal(ctx.persistedAttachments[0].storageKey, undefined);
});

test('an encrypted Word file says it is protected with a password', async () => {
    const ctx = makeCtx();
    await processAttachment({ name: 'locked.docx', type: DOCX, content: dataUrl(DOCX, F.cfbContainer({ encrypted: true })) }, /** @type {any} */ (ctx));
    assert.match(textOf(ctx.contentParts), /\[File facts: protected with a password/);
    assert.equal(ctx.persistedAttachments[0].storageKey, undefined, 'nothing to change in place');
});
