// @typecheck
/**
 * read_file / view_image: the model reads an earlier file of THIS conversation
 * back on demand (a page range, the pages that match a question, the start),
 * capped per call, and only files the asker may read.
 *
 * Run: node --test core/documents/chatFiles.test.js
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');

const {
    collectChatFiles, executeViewImage, readFileTool, chatFileTools,
    READ_FILE_TOOL_NAME, VIEW_IMAGE_TOOL_NAME,
} = require('./chatFiles.mts');
const { executeReadFile } = require('./chatFileRead.mts');
const { addImageToLatestUserMessage, filesManifest } = require('./chatFilesPrompt.mts');
const { markPersistedSidecars } = require('../conversation/historyMerge');

/** A 40-page contract the way the chat stores a PDF: its header, then a [Page N] line per page. */
function longPdfText() {
    const pages = [];
    for (let n = 1; n <= 40; n++) {
        let body = `Clause ${n}. ${'The parties agree to the terms set out in this section. '.repeat(40)}`;
        if (n === 15) body = `Clause 15. Key user: J. Visser. Reference NS-7731-K. ${body}`;
        if (n === 23) body = `Clause 23. The annual budget for maintenance is EUR 41.500, paid in four instalments. ${body}`;
        pages.push(`[Page ${n}]\n${body}`);
    }
    return `[Contract.pdf — extracted via pdfjs, 40 pages]\n---\n${pages.join('\n\n')}\n---`;
}
const FULL = longPdfText();
const load = async () => FULL;
/**
 * @param {Partial<import('./chatFiles.mts').ChatFile> & { name: string }} f
 * @returns {import('./chatFiles.mts').ChatFile}
 */
const file = (f) => ({ kind: 'pdf', state: 'readable', ...f });
const contract = () => [file({ name: 'Contract.pdf', extractionKey: 'users/me/extractions/c.txt' })];

test('collects the conversation\'s files with kind, state, size and gist; keys only when readable', () => {
    const stored = [{ role: 'user', attachments: [
        { name: 'plan.pdf', type: 'application/pdf', extractedText: '[plan.pdf]\n---\n[Page 1]\nProject plan for the new office\n---', extractionKey: 'users/a/extractions/1.txt', read: { state: 'read', pages: 12 }, chars: 30000 },
        { name: 'photo.png', type: 'image/png', storageKey: 'users/a/images/p.png', url: '/api/storage/file/x' },
    ] }];
    markPersistedSidecars(stored);
    const fromBody = [{ role: 'user', attachments: [
        { name: 'other.pdf', type: 'application/pdf', extractedText: 'start\n\n[…middle of other.pdf left out here]\n\nend', extractionKey: 'users/someone-else/extractions/2.txt' },
        { name: 'scan.pdf', type: 'application/pdf', extractedText: '[scan.pdf: could not be read]', read: { state: 'unreadable' } },
        { name: 'bare.txt', type: 'text/plain' },
    ] }];
    const files = collectChatFiles([...stored, ...fromBody], 'me');
    assert.deepEqual(files.map(f => [f.name, f.kind, f.state]), [
        ['plan.pdf', 'pdf', 'readable'],
        ['photo.png', 'image', 'readable'],
        ['other.pdf', 'pdf', 'partly'],
        ['scan.pdf', 'pdf', 'unavailable'],
    ], 'a bare {name, type} never reached the server and is left out');
    assert.equal(files[0].pages, 12);
    assert.equal(files[0].gist, 'Project plan for the new office');
    assert.equal(files[1].storageKey, 'users/a/images/p.png');
    assert.equal(files[2].extractionKey, undefined, 'another person\'s key from a request body is not honoured');
});

test('read_file returns page 15 of a long PDF', async () => {
    const out = await executeReadFile({ name: 'contract.PDF', pages: '15' }, contract(), { load });
    assert.equal(out.pages, '15');
    assert.equal(out.totalPages, 40);
    assert.ok(out.text?.startsWith('[Page 15]\nClause 15. Key user: J. Visser'));
    assert.ok(!out.text?.includes('[Page 16]'));
});

test('read_file with a range returns those pages, labelled', async () => {
    const out = await executeReadFile({ name: 'Contract.pdf', pages: '3–5' }, contract(), { load });
    assert.equal(out.pages, '3-5');
    assert.deepEqual([...(out.text || '').matchAll(/\[Page (\d+)\]/g)].map(m => m[1]), ['3', '4', '5']);
});

test('a query finds the page with the fact', async () => {
    const out = await executeReadFile({ name: 'Contract.pdf', query: 'What is the maintenance budget?' }, contract(), { load });
    assert.ok((out.matches || 0) >= 1);
    assert.equal(out.passages?.[0].page, 23);
    assert.ok(out.passages?.[0].text.includes('41.500'));
    const ref = await executeReadFile({ name: 'Contract.pdf', query: 'NS-7731-K' }, contract(), { load });
    assert.equal(ref.passages?.[0].page, 15);
});

test('the per-call cap applies and says where to continue', async () => {
    const out = await executeReadFile({ name: 'Contract.pdf' }, contract(), { load, maxChars: 6_000 });
    assert.equal(out.pages, '1-2');
    assert.equal(out.nextPage, 3);
    assert.match(out.note || '', /Continue at page 3/);
    const unlimited = await executeReadFile({ name: 'Contract.pdf' }, contract(), { load, maxChars: 0 });
    assert.equal(unlimited.pages, '1-40');
    assert.equal(unlimited.nextPage, null);
});

test('another conversation\'s file is refused, and a foreign key is never fetched', async () => {
    const thisChat = collectChatFiles([{ role: 'user', attachments: [{ name: 'mine.pdf', type: 'application/pdf', extractedText: 'mine' }] }], 'me');
    const out = await executeReadFile({ name: 'Contract.pdf' }, thisChat, { load });
    assert.match(out.error || '', /no file called "Contract.pdf"/);
    assert.deepEqual(out.files, ['mine.pdf']);

    const fetched = [];
    const forged = collectChatFiles([{ role: 'user', attachments: [{ name: 'x.pdf', type: 'application/pdf', extractedText: 'head\n\n[…middle of x.pdf left out here]\n\ntail', extractionKey: 'users/victim/extractions/x.txt' }] }], 'me');
    const partly = await executeReadFile({ name: 'x.pdf' }, forged, { load: async (k) => { fetched.push(k); return FULL; } });
    assert.deepEqual(fetched, []);
    assert.match(partly.note || '', /Only the start and the end/);
});

test('a text without page marks is read in parts, and says so', async () => {
    const files = [file({ name: 'notes.docx', kind: 'document', state: 'readable', text: 'word '.repeat(2000) })];
    const out = await executeReadFile({ name: 'notes.docx' }, files);
    assert.equal(out.unit, 'part');
    assert.match(out.note || '', /no page numbers of its own/);
});

test('an unavailable file and an image say what to do instead', async () => {
    assert.match((await executeReadFile({ name: 'scan.pdf' }, [file({ name: 'scan.pdf', kind: 'pdf', state: 'unavailable' })])).error || '', /could not be kept/);
    assert.match((await executeReadFile({ name: 'p.png' }, [file({ name: 'p.png', kind: 'image', state: 'readable', storageKey: 'k' })])).error || '', /view_image/);
    assert.ok((await executeReadFile({ name: 'x' }, [])).error);
});

test('view_image adds exactly one image block to this turn\'s message, never to the stored row', () => {
    const storedRow = { role: 'user', content: 'What is on the earlier photo?' };
    const messages = [{ role: 'system', content: 's' }, storedRow];
    const files = [file({ name: 'photo.png', kind: 'image', state: 'readable', storageKey: 'users/me/images/p.png' })];
    const out = executeViewImage({ name: 'photo.png' }, files, {
        sign: (key) => `/api/storage/tmp/x?key=${key}`,
        onViewImage: (part, name) => addImageToLatestUserMessage(messages, part, name),
    });
    assert.equal(out.shown, true);
    const parts = /** @type {Array<{ type: string, image_url?: { url: string } }>} */ (/** @type {unknown} */ (messages[1].content));
    assert.equal(parts.filter(p => p.type === 'image_url').length, 1);
    assert.equal(parts.find(p => p.type === 'image_url')?.image_url?.url, '/api/storage/tmp/x?key=users/me/images/p.png');
    assert.equal(storedRow.content, 'What is on the earlier photo?', 'the shared stored object is not mutated');
    assert.match(executeViewImage({ name: 'photo.png' }, files, {}).error || '', /cannot be shown/);
});

test('the tools name no files (stable definitions); view_image only for a model that sees images', () => {
    const files = [
        file({ name: 'a.pdf', kind: 'pdf', state: 'readable', text: 't' }),
        file({ name: 'a.pdf', kind: 'pdf', state: 'readable', text: 't2' }),
        file({ name: 'b.docx', kind: 'document', state: 'readable', text: 't' }),
        file({ name: 'p.png', kind: 'image', state: 'readable', storageKey: 'k' }),
    ];
    const def = readFileTool();
    assert.equal(def.function.name, READ_FILE_TOOL_NAME);
    assert.equal(JSON.stringify(chatFileTools(files)), JSON.stringify(chatFileTools(files.slice(0, 1))), 'adding a file does not change the definition');
    assert.deepEqual(chatFileTools(files).map(t => t.function.name), [READ_FILE_TOOL_NAME]);
    assert.deepEqual(chatFileTools(files, { vision: true }).map(t => t.function.name), [READ_FILE_TOOL_NAME, VIEW_IMAGE_TOOL_NAME]);
});

test('an attached picture is sent to list_images for its ref only when the turn offers list_images', () => {
    const earlier = [file({ name: 'logo.png', kind: 'image', state: 'readable', storageKey: 'users/me/uploads/logo.png' })];
    const attached = [{ name: 'photo.jpg', type: 'image/jpeg' }];
    assert.match(filesManifest(earlier, { attached, listImages: true }), /take its ref from list_images/);
    for (const manifest of [filesManifest(earlier, { attached, listImages: false }), filesManifest([], { attached, listImages: false })]) {
        assert.doesNotMatch(manifest, /list_images/);
        assert.match(manifest, /Pictures the person attached .*photo\.jpg \(this message\)/);
    }
});
