/**
 * routes/filePreviewDrafts.mts — a Word, Excel or PowerPoint file still in the chat's composer, kept a short while under
 * the person's own users/<id>/drafts/ so the file panel shows it before sending, through the panel's own preview route
 * (its own-prefix rule unchanged). The upload guard checks size and kind; another organisation's member gets 404 for
 * the draft, its picture, its map and its removal; a person holds a limited number of drafts.
 *
 * Run: cd server && node --test routes/filePreviewDrafts.test.js
 */
'use strict';

const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const { Readable } = require('node:stream');
const { serve } = require('../testUtils/routeHarness');
const { makeFilePreviewsRouter } = require('./filePreviews.mts');
const { uploadGuard } = require('../middleware/uploadGuard');
const { DRAFT_MIMES } = require('../core/documents/preview/chatDraftFiles.mts');
const { runOoxmlJobInProcess } = require('../core/documents/ooxml/worker.mts');
const P = require('../testUtils/ooxmlPptxFixtures');

const ANN = { id: 'ann', organizationId: 'org-a', role: 'user' };
const BOB = { id: 'bob', organizationId: 'org-b', role: 'user' };
const PPTX = DRAFT_MIMES.pptx;

const files = new Map();
const storage = {
    isAvailable: () => true,
    streamFile: async (key) => {
        if (!files.has(key)) throw new Error('missing');
        const bytes = files.get(key);
        return { stream: Readable.from([bytes]), contentLength: bytes.length };
    },
    uploadFile: async (key, buffer) => { files.set(key, buffer); },
    uploadSealedFile: async (key, buffer) => { files.set(key, buffer); },
    deleteFile: async (key) => { files.delete(key); },
    listDated: async (prefix) => [...files.keys()].filter((k) => k.startsWith(prefix)).map((key) => ({ key, lastModified: new Date() })),
};
const cleanup = require('../core/documents/preview/previewCleanup.mts');

/** The draft index in memory: per person their keys, oldest first. */
const rows = new Map();
const index = {
    add: async (userId, key, max) => {
        const keys = [...(rows.get(userId) ?? []), key];
        const over = max > 0 && keys.length > max ? keys.slice(0, keys.length - max) : [];
        rows.set(userId, keys.slice(over.length));
        return over;
    },
    remove: async (userId, key) => { rows.set(userId, (rows.get(userId) ?? []).filter((k) => k !== key)); },
    all: async () => [...rows].map(([userId, keys]) => ({ userId, keys })),
};

const router = makeFilePreviewsRouter({
    requireAuth: (req, res, next) => (req.session?.user ? next() : res.status(401).json({ error: 'Not authenticated' })),
    storage,
    renderer: { renderOfficeToPdf: async () => ({ status: 'unavailable' }) },
    runJob: (request) => runOoxmlJobInProcess(request),
    limits: { maxFileBytes: 0, maxVersions: 20 },
    conversations: () => ({ readMessages: async () => null, appendRow: async () => undefined }),
    drafts: {
        storage, index,
        rateLimit: (_req, _res, next) => next(),
        upload: uploadGuard({ maxBytes: 2 * 1024 * 1024, allow: Object.values(DRAFT_MIMES) }),
        maxPerUser: () => 2,
        previewHash: (key) => cleanup.hashOfObject(key, storage),
        removePreviews: (userId, hash) => cleanup.removePreviewsOf(userId, [hash], storage),
    },
});
const api = serve('/api/file-previews', router, { user: ANN });
after(() => api.close());

const form = (bytes, name, type) => {
    const f = new FormData();
    f.append('file', new Blob([bytes], { type }), name);
    return f;
};
const upload = async (bytes, name = 'Deck.pptx', type = PPTX, user = ANN) => api.call('POST', '/api/file-previews/drafts', { user, body: form(bytes, name, type) });

test('a deck in the composer is kept under my own drafts, without its name, and the panel draws and maps it', async () => {
    const res = await upload(await P.layoutDeck());
    assert.equal(res.status, 201);
    const key = res.body.file;
    assert.ok(key.startsWith('users/ann/drafts/') && key.endsWith('.pptx'), key);
    assert.ok(!key.includes('Deck'), 'no file name in the key');
    const map = await api.call('GET', `/api/file-previews?file=${encodeURIComponent(key)}&part=map`, { user: ANN });
    assert.equal(map.status, 200);
    assert.equal(map.body.selectable, true);
    const pdf = await api.call('GET', `/api/file-previews?file=${encodeURIComponent(key)}&part=pdf`, { user: ANN });
    assert.equal(pdf.status, 503, 'no renderer in this test: the panel says so, as for a sent file');
});

test('a member of another organisation gets 404 for my draft: its picture, its map and its removal', async () => {
    const key = (await upload(await P.layoutDeck())).body.file;
    for (const part of ['pdf', 'map']) {
        const res = await api.call('GET', `/api/file-previews?file=${encodeURIComponent(key)}&part=${part}`, { user: BOB });
        assert.equal(res.status, 404, part);
    }
    const gone = await api.call('DELETE', `/api/file-previews/drafts?file=${encodeURIComponent(key)}`, { user: BOB });
    assert.equal(gone.status, 404);
    assert.ok(files.has(key), 'still there');
});

test('removing my draft deletes the file and the previews made of it; a key that is not a draft of mine is a 404', async () => {
    const deck = await P.layoutDeck();
    const key = (await upload(deck)).body.file;
    const sha = require('node:crypto').createHash('sha256').update(deck).digest('hex');
    files.set(`users/ann/previews/${sha}-lo1.pdf`, Buffer.from('%PDF draft'));
    files.set(`users/ann/previews/${'0'.repeat(64)}-lo1.pdf`, Buffer.from('%PDF other'));
    const res = await api.call('DELETE', `/api/file-previews/drafts?file=${encodeURIComponent(key)}`, { user: ANN });
    assert.equal(res.status, 204);
    assert.ok(!files.has(key));
    assert.ok(!files.has(`users/ann/previews/${sha}-lo1.pdf`), 'nothing of a file that was not sent stays behind');
    assert.ok(files.has(`users/ann/previews/${'0'.repeat(64)}-lo1.pdf`), 'another file\'s preview stays');
    files.set('users/ann/uploads/Deck.pptx', Buffer.from('PK'));
    assert.equal((await api.call('DELETE', `/api/file-previews/drafts?file=${encodeURIComponent('users/ann/uploads/Deck.pptx')}`, { user: ANN })).status, 404);
    assert.ok(files.has('users/ann/uploads/Deck.pptx'), 'an upload is never removed here');
    assert.equal((await api.call('DELETE', `/api/file-previews/drafts?file=${encodeURIComponent('users/ann/drafts/../uploads/Deck.pptx')}`, { user: ANN })).status, 404);
});

test('only a Word, Excel or PowerPoint file whose bytes are one; nothing at all without a session', async () => {
    assert.equal((await upload(Buffer.from('%PDF-1.7'), 'offer.pdf', 'application/pdf')).status, 415);
    assert.equal((await upload(Buffer.from('not a zip'), 'Deck.pptx')).status, 415, 'the guard sniffs the bytes');
    assert.equal((await upload(Buffer.alloc(3 * 1024 * 1024, 80), 'Deck.pptx')).status, 413);
    assert.equal((await upload(await P.layoutDeck(), 'Deck.pptx', PPTX, null)).status, 401);
});

test('a person holds at most the set number of drafts: the oldest goes', async () => {
    rows.clear();
    const keys = [];
    for (let i = 0; i < 3; i += 1) keys.push((await upload(await P.layoutDeck())).body.file);
    assert.deepEqual(rows.get('ann'), keys.slice(1));
    assert.ok(!files.has(keys[0]));
});
