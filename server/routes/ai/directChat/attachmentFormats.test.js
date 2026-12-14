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

test('a spreadsheet sent back after a reload keeps the document it was imported as, and this turn may read that one only', async () => {
    const { createDocumentScope } = require('../../../core/documents/aiDocumentScope');
    const copy = '11111111-2222-4333-8444-555555555555';
    const ctx = { ...makeCtx(), documentScope: createDocumentScope({ message: 'maak er een dashboard van' }) };
    const sentBack = {
        name: 'Budget.xlsx', type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        storageKey: 'users/u1/uploads/Budget.xlsx', format: 'xlsx',
        extractedText: `[Spreadsheet: Budget.xlsx]\n---\nx\n---\n[An analysis copy of "Budget.xlsx" is kept as document ${copy}]`,
        analysisCopy: { documentId: copy }, read: { state: 'read' },
    };
    await processAttachment(/** @type {any} */ (sentBack), /** @type {any} */ (ctx));
    assert.deepEqual(ctx.persistedAttachments[0].analysisCopy, { documentId: copy }, 'the new user row still names it');
    assert.ok(ctx.documentScope.has(copy), 'the id its text names again is in scope');
    assert.ok(!ctx.documentScope.has('99999999-8888-4777-8666-555555555555'));
    const csv = { ...makeCtx(), documentScope: createDocumentScope({}) };
    await processAttachment(/** @type {any} */ ({ name: 'list.csv', type: 'text/csv', extractedText: 'a', documentId: copy, read: { state: 'read' } }), /** @type {any} */ (csv));
    assert.equal(csv.persistedAttachments[0].documentId, copy, 'the chip of a CSV still opens its sheet');
    assert.ok(csv.documentScope.has(copy));
    const junk = { ...makeCtx(), documentScope: createDocumentScope({}) };
    await processAttachment(/** @type {any} */ ({ name: 'x.csv', type: 'text/csv', extractedText: 'a', documentId: 'not-a-document', analysisCopy: 'x' }), /** @type {any} */ (junk));
    assert.deepEqual([junk.persistedAttachments[0].documentId, junk.persistedAttachments[0].analysisCopy, junk.documentScope.ids()], [undefined, undefined, []]);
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

test('MP4 uploads are temporary, isolated to Astra global and blocked under Privacy Shield', async () => {
    const { EventEmitter } = require('node:events');
    const res = new EventEmitter();
    const att = { name: 'private.mp4', type: 'video/mp4', content: 'data:video/mp4;base64,' + Buffer.from('0000ftypisom').toString('base64') };
    let uploads = 0;
    const deleted = [];
    const files = {
        create: async ({ file, expires_after, purpose }) => {
            uploads++;
            assert.equal(file.name, 'clip.mp4');
            assert.equal(purpose, 'user_data');
            assert.equal(expires_after.seconds, 86400);
            return { id: 'file-video' };
        },
        delete: async id => { deleted.push(id); },
    };
    const config = { apiKey: 'k', providerType: 'openai' };
    const base = { config, modelId: 'gpt-6.3-astra', res, adapter: { createClient: () => ({ files }) } };
    for (const change of [{ shield: { enabled: true } }, { config: { ...config, url: 'https://eu.api.openai.com/v1' } }, { modelId: 'gpt-6.2-astra' }]) {
        const ctx = { ...makeCtx(), ...base, ...change };
        await processAttachment(att, ctx);
        assert.equal(ctx.persistedAttachments[0].read.state, 'unreadable');
    }
    assert.equal(uploads, 0);
    const ctx = { ...makeCtx(), ...base };
    await processAttachment(att, ctx);
    assert.deepEqual(ctx.contentParts, [{ type: 'input_video_reference', execution: 'server', file_id: 'file-video' }]);
    assert.ok(!JSON.stringify(ctx.persistedAttachments).includes('file-video'));
    assert.equal(uploads, 1);
    res.emit('close');
    assert.deepEqual(deleted, ['file-video']);
});
