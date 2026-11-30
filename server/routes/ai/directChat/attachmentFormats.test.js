// @typecheck
/**
 * Direct chat reads what the composer sends and keeps what it read:
 *   - a .txt sent as a data: URL is read (not "uploaded and stored")
 *   - a stored sidecar sent back on retry/edit after a reload stays on the turn
 *   - a scan without text is transcribed once and the transcript kept
 *   - a file that cannot be read leaves a sidecar that says so
 *
 * Storage is off in this test (uploads return null); the extractor and the
 * vision call are the real seams.
 *
 * Run: node --test routes/ai/directChat/attachmentFormats.test.js
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');

const storageStore = require('../../../stores/storageStore');
storageStore.isAvailable = () => false;
const surfaceUsage = require('../../../core/llm/surfaceUsage');
/** @type {object[]} */
const usageRows = [];
surfaceUsage.logSurfaceUsage = (row) => { usageRows.push(row); };

const { processAttachment } = require('./attachmentFormats');

/**
 * @param {Partial<{ vision: boolean, chat: (...a: unknown[]) => Promise<{ content: string }> }>} [opts]
 */
function makeCtx(opts = {}) {
    /** @type {Array<Record<string, any>>} */
    const contentParts = [];
    /** @type {Array<Record<string, any>>} */
    const persistedAttachments = [];
    const ctx = {
        req: /** @type {any} */ ({}), send: () => {}, documentScope: undefined,
        userId: 'u1', orgId: 'o1', convId: 'c1', modelId: 'm1',
        adapter: { supportsVision: () => !!opts.vision, chat: opts.chat || (async () => ({ content: '' })) },
        config: { apiKey: 'k', url: 'https://x/' }, shield: null, summaries: [],
        contentParts, persistedAttachments,
        /** @param {Record<string, unknown> & { name: string }} base @param {string} [fullText] */
        pushAttachment: async (base, fullText) => { persistedAttachments.push(fullText ? { ...base, extractedText: fullText } : base); },
        /** @param {string} text */
        scan: async (text) => text,
    };
    return ctx;
}

const dataUrl = (/** @type {string} */ mime, /** @type {string} */ text) => `data:${mime};base64,${Buffer.from(text).toString('base64')}`;
const textOf = (/** @type {Array<Record<string, any>>} */ parts) => parts.filter(p => p.type === 'text').map(p => p.text).join('\n');

test('a .txt from the composer (a data: URL) is read into the turn and kept', async () => {
    const ctx = makeCtx();
    await processAttachment({ name: 'notes.txt', type: 'text/plain', content: dataUrl('text/plain', 'dossier number DN-4471') }, /** @type {any} */ (ctx));
    assert.ok(textOf(ctx.contentParts).includes('DN-4471'));
    assert.ok(!textOf(ctx.contentParts).includes('uploaded'));
    assert.equal(ctx.persistedAttachments.length, 1);
    assert.ok(ctx.persistedAttachments[0].extractedText.includes('DN-4471'));
    assert.deepEqual(ctx.persistedAttachments[0].read, { state: 'read' });
});

test('a type nothing here can read leaves a plain note and a sidecar', async () => {
    const ctx = makeCtx();
    await processAttachment({ name: 'archive.zip', type: 'application/zip', content: 'data:application/zip;base64,UEsDBA==' }, /** @type {any} */ (ctx));
    assert.match(textOf(ctx.contentParts), /could not be read/);
    assert.ok(!textOf(ctx.contentParts).includes('uploaded and stored'));
    assert.equal(ctx.persistedAttachments.length, 1);
    assert.deepEqual(ctx.persistedAttachments[0].read, { state: 'unreadable' });
});

test('a stored sidecar sent back without content (retry after reload) stays on the turn', async () => {
    const ctx = makeCtx();
    await processAttachment(/** @type {any} */ ({
        name: 'plan.pdf', type: 'application/pdf',
        url: '/api/storage/file/users/u1/uploads/plan.pdf',
        extractedText: '[plan.pdf]\n---\nbudget 41.500\n---',
        extractionKey: 'users/someone-else/extractions/x.txt',
        storageKey: 'users/u1/uploads/plan.pdf',
        read: { state: 'read', pages: 32 },
    }), /** @type {any} */ (ctx));
    assert.ok(textOf(ctx.contentParts).includes('budget 41.500'));
    assert.deepEqual(ctx.persistedAttachments, [{
        name: 'plan.pdf', type: 'application/pdf', storageKey: 'users/u1/uploads/plan.pdf',
        url: '/api/storage/file/users/u1/uploads/plan.pdf', extractedText: '[plan.pdf]\n---\nbudget 41.500\n---',
        read: { state: 'read', pages: 32 },
    }], 'another person\'s extraction key is dropped');
});

test('a scan without text is transcribed once and the transcript kept for later turns', async () => {
    const extractor = require('../../../core/documents/attachmentExtractor');
    const original = extractor.extractAttachment;
    extractor.extractAttachment = async () => ({ kind: 'images', images: [{ mimeType: 'image/png', base64: 'AAAA' }], meta: { renderedPages: 1, numPages: 1 } });
    /** @type {unknown[][]} */
    const calls = [];
    try {
        const ctx = makeCtx({ vision: true, chat: async (...args) => { calls.push(args); return { content: '--- page 1 ---\nOrder ZK-55120' }; } });
        await processAttachment({ name: 'scan.pdf', type: 'application/pdf', content: 'data:application/pdf;base64,JVBERi0=' }, /** @type {any} */ (ctx));
        assert.equal(calls.length, 1, 'one vision call');
        assert.ok(ctx.contentParts.some(p => p.type === 'image_url'), 'the pictures still go into this turn');
        const side = ctx.persistedAttachments[0];
        assert.ok(side.extractedText.includes('ZK-55120'), 'the transcript is what later turns replay');
        assert.deepEqual(side.read, { state: 'scan', pages: 1 });
        assert.equal(/** @type {any} */ (usageRows.at(-1)).source, 'chat_file_read');
    } finally {
        extractor.extractAttachment = original;
    }
});

test('a scan the model could not transcribe says truthfully that no text was kept', async () => {
    const extractor = require('../../../core/documents/attachmentExtractor');
    const original = extractor.extractAttachment;
    extractor.extractAttachment = async () => ({ kind: 'images', images: [{ mimeType: 'image/png', base64: 'AAAA' }], meta: { renderedPages: 1 } });
    try {
        const ctx = makeCtx({ vision: true, chat: async () => { throw new Error('provider down'); } });
        await processAttachment({ name: 'scan.pdf', type: 'application/pdf', content: 'data:application/pdf;base64,JVBERi0=' }, /** @type {any} */ (ctx));
        const side = ctx.persistedAttachments[0];
        assert.match(side.extractedText, /no text of it was kept/);
        assert.ok(!side.extractedText.includes('rendered as images'));
        assert.deepEqual(side.read, { state: 'pictures', pages: 1 });
    } finally {
        extractor.extractAttachment = original;
    }
});

test('a PDF that fails to process still leaves a sidecar note', async () => {
    const extractor = require('../../../core/documents/attachmentExtractor');
    const original = extractor.extractAttachment;
    extractor.extractAttachment = async () => { throw new Error('boom'); };
    try {
        const ctx = makeCtx();
        await processAttachment({ name: 'broken.pdf', type: 'application/pdf', content: 'data:application/pdf;base64,JVBERi0=' }, /** @type {any} */ (ctx));
        assert.equal(ctx.persistedAttachments.length, 1);
        assert.deepEqual(ctx.persistedAttachments[0].read, { state: 'unreadable' });
        assert.ok(!textOf(ctx.contentParts).includes('boom'), 'no internal error text in the prompt');
    } finally {
        extractor.extractAttachment = original;
    }
});
