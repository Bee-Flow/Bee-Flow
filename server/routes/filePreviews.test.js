/**
 * routes/filePreviews.mts — the file panel beside the chat: GET /api/file-previews (part=pdf|map) and
 * POST /api/file-previews/restore. Only keys under the caller's own prefix: a member of another
 * organisation asking for somebody else's file gets the same 404 as for a file that does not exist.
 * The renderer is injected (each of its answers: ready, queued, rendering, busy, failed, unsupported,
 * unavailable); the hit map is the real worker job run in process. The real renderer (the seam) is
 * checked in core/documents/preview/previewSource.test.js.
 *
 * Run: cd server && node --test routes/filePreviews.test.js
 */
'use strict';

const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const { Readable } = require('node:stream');
const { serve } = require('../testUtils/routeHarness');
const { makeFilePreviewsRouter } = require('./filePreviews.mts');
const { runOoxmlJobInProcess } = require('../core/documents/ooxml/worker.mts');
const P = require('../testUtils/ooxmlPptxFixtures');

const ANN = { id: 'ann', organizationId: 'org-a', role: 'user' };
const BOB = { id: 'bob', organizationId: 'org-b', role: 'user' };
const PDF = Buffer.from('%PDF-1.7 fake');

function memoryStorage(files) {
    let n = 0;
    return {
        files,
        isAvailable: () => true,
        streamFile: async (key) => {
            if (!files.has(key)) throw new Error('missing');
            const bytes = files.get(key);
            return { stream: Readable.from([bytes]), contentLength: bytes.length };
        },
        uploadFile: async (key, buffer) => { files.set(key, buffer); },
        buildKey: (userId, category, name) => `users/${userId}/${category}/${++n}_${name}`,
        buildProxyUrl: (key) => `/api/storage/file/${key}`,
    };
}

let renderAnswer = { status: 'unavailable' };
const rendered = [];
const appended = [];
let conversation = [];

const build = async () => {
    const deck = await P.layoutDeck();
    const storage = memoryStorage(new Map([
        ['users/ann/uploads/offer.pdf', PDF],
        ['users/ann/uploads/Deck.pptx', deck],
        ['users/ann/documents/2_Deck.pptx', deck],
        ['users/ann/uploads/notes.docx', Buffer.from('PK fake docx')],
        ['users/ann/uploads/photo.png', Buffer.from('png')],
    ]));
    return { storage, router: makeFilePreviewsRouter({
        requireAuth: (req, res, next) => (req.session?.user ? next() : res.status(401).json({ error: 'Not authenticated' })),
        storage,
        renderer: { renderOfficeToPdf: async (input) => { rendered.push(input); return renderAnswer; } },
        runJob: (request) => runOoxmlJobInProcess(request),
        limits: { maxFileBytes: 0, maxVersions: 20 },
        // Every answer of the stub renderer at once; the wait on a conversion is checked on its own below.
        pdfWaitMs: 0,
        conversations: () => ({
            readMessages: async (id, userId) => (id === 'c1' && userId === 'ann' ? conversation : null),
            appendRow: async (id, userId, row, context) => { appended.push({ id, userId, row, anchorId: context.anchorId }); },
        }),
    }) };
};

let api;
let storage;
test.before(async () => {
    const built = await build();
    storage = built.storage;
    api = serve('/api/file-previews', built.router, { user: ANN });
});
after(() => api && api.close());

const preview = (key, part, user = ANN) => api.call('GET', `/api/file-previews?file=${encodeURIComponent(key)}&part=${part}`, { user });

test('a PDF of my own is served as itself', async () => {
    const res = await preview('users/ann/uploads/offer.pdf', 'pdf');
    assert.equal(res.status, 200);
    assert.equal(res.headers.get('content-type'), 'application/pdf');
    assert.equal(res.text, PDF.toString());
});

test('a member of another organisation gets 404 for my file, for the picture, the map and a restore', async () => {
    for (const part of ['pdf', 'map']) {
        const res = await preview('users/ann/uploads/Deck.pptx', part, BOB);
        assert.equal(res.status, 404, part);
        assert.equal(res.body.code, 'file_not_found');
    }
    const restore = await api.call('POST', '/api/file-previews/restore', { user: BOB, body: { file: 'users/ann/uploads/Deck.pptx', conversationId: 'c1' } });
    assert.equal(restore.status, 404);
    assert.deepEqual(appended, []);
});

test('a key that climbs out of my prefix, or a file that is not there, is a 404 too', async () => {
    assert.equal((await preview('users/ann/../bob/x.pdf', 'pdf')).status, 404);
    assert.equal((await preview('users/ann/uploads/gone.pdf', 'pdf')).status, 404);
});

test('an Office file without a renderer: 503 renderer_unavailable; with one: 202 while it works, then the PDF', async () => {
    renderAnswer = { status: 'unavailable' };
    const none = await preview('users/ann/uploads/Deck.pptx', 'pdf');
    assert.equal(none.status, 503);
    assert.equal(none.body.code, 'renderer_unavailable');

    renderAnswer = { status: 'queued', position: 2 };
    const queued = await preview('users/ann/uploads/Deck.pptx', 'pdf');
    assert.equal(queued.status, 202);
    assert.deepEqual(queued.body, { status: 'queued', position: 2, retryAfterMs: 3500 });
    assert.equal(rendered.at(-1).format, 'pptx');
    assert.equal(rendered.at(-1).ownerPrefix, 'users/ann/');

    renderAnswer = { status: 'ready', pdf: PDF };
    const ready = await preview('users/ann/uploads/notes.docx', 'pdf');
    assert.equal(ready.status, 200);
    assert.equal(ready.text, PDF.toString());
});

test('every answer of the converter has its own: busy waits like queued, a refused file 422, too large or another format 415', async () => {
    renderAnswer = { status: 'rendering', position: 0, retryAfterMs: 1000 };
    const rendering = await preview('users/ann/uploads/Deck.pptx', 'pdf');
    assert.deepEqual([rendering.status, rendering.body], [202, { status: 'rendering', position: 0, retryAfterMs: 1000 }]);
    renderAnswer = { status: 'busy', retryAfterMs: 5000 };
    const busy = await preview('users/ann/uploads/Deck.pptx', 'pdf');
    assert.deepEqual([busy.status, busy.body], [202, { status: 'busy', position: null, retryAfterMs: 5000 }]);
    renderAnswer = { status: 'failed', retryAfterMs: 90000 };
    const failed = await preview('users/ann/uploads/Deck.pptx', 'pdf');
    assert.equal(failed.status, 422);
    assert.deepEqual(failed.body, { code: 'preview_failed', error: 'The preview could not be made.', retryAfterMs: 90000 });
    renderAnswer = { status: 'unsupported', reason: 'too_large' };
    const large = await preview('users/ann/uploads/Deck.pptx', 'pdf');
    assert.deepEqual([large.status, large.body.code], [415, 'preview_too_large']);
    renderAnswer = { status: 'unsupported', reason: 'format' };
    const format = await preview('users/ann/uploads/Deck.pptx', 'pdf');
    assert.deepEqual([format.status, format.body.code], [415, 'preview_unsupported']);
});

test('the first ask waits on a conversion on its way: a small file is answered with its PDF, a slow one with 202', async () => {
    const { PDF_FIRST_WAIT_MS } = require('./filePreviews.mts');
    const waits = [];
    let slow = false;
    const waiting = serve('/api/file-previews', makeFilePreviewsRouter({
        requireAuth: (req, res, next) => next(),
        storage,
        renderer: {
            renderOfficeToPdf: async () => { throw new Error('the route asks the renderer that waits'); },
            renderOfficeToPdfWithin: async (input, waitMs) => {
                waits.push([input.format, input.priority, waitMs]);
                return slow ? { status: 'rendering', position: 0, retryAfterMs: 500 } : { status: 'ready', pdf: PDF };
            },
        },
        runJob: (request) => runOoxmlJobInProcess(request),
        limits: { maxFileBytes: 0, maxVersions: 20 },
        conversations: () => ({ readMessages: async () => null, appendRow: async () => {} }),
    }), { user: ANN });
    try {
        const ask = () => waiting.call('GET', `/api/file-previews?file=${encodeURIComponent('users/ann/uploads/Deck.pptx')}&part=pdf`, { user: ANN });
        const ready = await ask();
        assert.equal(ready.status, 200);
        assert.equal(ready.text, PDF.toString());
        assert.equal(PDF_FIRST_WAIT_MS, 1500);
        assert.deepEqual(waits, [['pptx', undefined, 1500]], 'one ask, interactive, waiting 1.5 s');
        slow = true;
        const later = await ask();
        assert.deepEqual([later.status, later.body], [202, { status: 'rendering', position: 0, retryAfterMs: 500 }]);
        // A miniature in a grid asks ahead of need: behind every person who opened a file.
        const tile = await waiting.call('GET', `/api/file-previews?file=${encodeURIComponent('users/ann/uploads/Deck.pptx')}&part=pdf&priority=background`, { user: ANN });
        assert.equal(tile.status, 202);
        assert.deepEqual(waits.at(-1), ['pptx', 'background', 1500]);
        const odd = await waiting.call('GET', `/api/file-previews?file=${encodeURIComponent('users/ann/uploads/Deck.pptx')}&part=pdf&priority=urgent`, { user: ANN });
        assert.equal(odd.status, 400);
    } finally {
        await waiting.close();
    }
});

test('a renderer that cannot wait is asked again within the wait: the conversion done meanwhile comes back on the first ask', async () => {
    const answers = [{ status: 'rendering', position: 0, retryAfterMs: 150 }, { status: 'ready', pdf: PDF }];
    let asked = 0;
    const polling = serve('/api/file-previews', makeFilePreviewsRouter({
        requireAuth: (req, res, next) => next(),
        storage,
        renderer: { renderOfficeToPdf: async () => answers[Math.min(asked++, answers.length - 1)] },
        runJob: (request) => runOoxmlJobInProcess(request),
        limits: { maxFileBytes: 0, maxVersions: 20 },
        conversations: () => ({ readMessages: async () => null, appendRow: async () => {} }),
    }), { user: ANN });
    try {
        const res = await polling.call('GET', `/api/file-previews?file=${encodeURIComponent('users/ann/uploads/notes.docx')}&part=pdf`, { user: ANN });
        assert.equal(res.status, 200);
        assert.equal(asked, 2);
    } finally {
        await polling.close();
    }
});

test('a picture or a query it does not take: 415 and 400', async () => {
    assert.equal((await preview('users/ann/uploads/photo.png', 'pdf')).status, 415);
    assert.equal((await preview('users/ann/uploads/offer.pdf', 'thumbnail')).status, 400);
    assert.equal((await api.call('GET', '/api/file-previews?part=pdf', { user: ANN })).status, 400);
});

test('the map of a presentation is selectable and comes from its own geometry; other files have none', async () => {
    const map = await preview('users/ann/uploads/Deck.pptx', 'map');
    assert.equal(map.status, 200);
    assert.equal(map.body.selectable, true);
    assert.deepEqual(map.body.pages.map((p) => p.slide), [1, 2, 3, 4]);
    assert.equal(map.body.pages[0].objects[0].ref, 's1/bg');
    assert.deepEqual((await preview('users/ann/uploads/offer.pdf', 'map')).body, { selectable: false, pages: [] });
});

test('restore stores the older version again as the newest and places its card after the last message', async () => {
    conversation = [
        { id: 'm1', role: 'user', content: 'here', attachments: [{ name: 'Deck.pptx', type: 'application/vnd.openxmlformats-officedocument.presentationml.presentation', storageKey: 'users/ann/uploads/Deck.pptx', format: 'pptx', extractedText: 'x' }] },
        { id: 'm2', role: 'assistant', content: 'done', files: [{ officeOf: { name: 'Deck.pptx', version: 2, storageKey: 'users/ann/documents/2_Deck.pptx', format: 'pptx' } }] },
    ];
    const res = await api.call('POST', '/api/file-previews/restore', { user: ANN, body: { file: 'users/ann/uploads/Deck.pptx', conversationId: 'c1' } });
    assert.equal(res.status, 200);
    const of = res.body.card.officeOf;
    assert.equal(of.version, 3);
    assert.deepEqual(of.derivedFrom, { name: 'Deck.pptx', version: 1 });
    assert.ok(of.storageKey.startsWith('users/ann/documents/'));
    assert.deepEqual(storage.files.get(of.storageKey), storage.files.get('users/ann/uploads/Deck.pptx'));
    const [placed] = appended;
    assert.equal(placed.anchorId, 'm2');
    assert.deepEqual(placed.row.fileRestore, { name: 'Deck.pptx', from: 1, version: 3 });
    assert.equal(placed.row.files[0].officeOf.version, 3);
    assert.deepEqual(res.body.message, placed.row);
});

test('restore refuses a key of mine that is not a file of that conversation, and a conversation I cannot read', async () => {
    appended.length = 0;
    const other = await api.call('POST', '/api/file-previews/restore', { user: ANN, body: { file: 'users/ann/uploads/offer.pdf', conversationId: 'c1' } });
    assert.equal(other.status, 404);
    const elsewhere = await api.call('POST', '/api/file-previews/restore', { user: ANN, body: { file: 'users/ann/uploads/Deck.pptx', conversationId: 'c-other' } });
    assert.equal(elsewhere.status, 404);
    assert.equal((await api.call('POST', '/api/file-previews/restore', { user: ANN, body: { file: 'x' } })).status, 400);
    assert.deepEqual(appended, []);
});
