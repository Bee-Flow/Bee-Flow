/**
 * routes/meFiles.mts — GET /api/me/files: the files of the caller's own chats. The session gate answers first,
 * then the per-person rate limit, then the query schema (`before`, an ISO date-time with an offset); the use
 * case gets the caller's id and session key only, never an id from the request.
 *
 * Run: cd server && node --test routes/meFiles.test.js
 */
'use strict';

const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const { serve, assertRefused } = require('../testUtils/routeHarness');
const { makeMeFilesRouter } = require('./meFiles.mts');

const ANN = { id: 'ann', organizationId: 'org-a', role: 'user' };
const calls = [];
let limited = false;
const router = makeMeFilesRouter({
    requireAuth: (req, res, next) => (req.session?.user ? next() : res.status(401).json({ error: 'Not authenticated' })),
    rateLimit: (_req, res, next) => (limited ? res.status(429).json({ error: 'Too many requests' }) : next()),
    list: async (req) => {
        calls.push(req);
        return { conversations: [], window: 100, more: false, before: null };
    },
});
const api = serve('/api/me/files', router, { user: ANN, session: { encryptionKey: 'session-key' } });
after(() => api.close());

test('without a session: 401, and nothing is listed', async () => {
    const res = await api.call('GET', '/api/me/files', { user: null });
    assert.equal(res.status, 401);
    assert.equal(calls.length, 0);
});

test('the caller\'s own files, with their session key, uncached', async () => {
    calls.length = 0;
    const res = await api.call('GET', '/api/me/files?before=2026-12-01T10:00:00.123456Z');
    assert.equal(res.status, 200);
    assert.deepEqual(res.body, { conversations: [], window: 100, more: false, before: null });
    assert.deepEqual(calls, [{ userId: 'ann', encryptionKey: 'session-key', before: '2026-12-01T10:00:00.123456Z' }]);
    assert.match(res.headers.get('cache-control') || '', /no-store/);
    await api.call('GET', '/api/me/files');
    assert.equal(calls[1].before, null);
});

test('before must be an ISO date-time with an offset; unknown parameters are refused', async () => {
    calls.length = 0;
    for (const bad of ['yesterday', '2026-12-01', '2026-12-01T10:00:00', '']) {
        assertRefused(assert, await api.call('GET', `/api/me/files?before=${encodeURIComponent(bad)}`), 'query.before');
    }
    assertRefused(assert, await api.call('GET', '/api/me/files?userId=bob'));
    assert.equal(calls.length, 0);
});

test('the rate limit answers before the list is read', async () => {
    calls.length = 0;
    limited = true;
    try {
        assert.equal((await api.call('GET', '/api/me/files')).status, 429);
    } finally {
        limited = false;
    }
    assert.equal(calls.length, 0);
});

test('a chat nobody named is called "new chat" in the person\'s language, never the store\'s English placeholder', async () => {
    const dutch = makeMeFilesRouter({
        requireAuth: (_req, _res, next) => next(),
        rateLimit: (_req, _res, next) => next(),
        list: async () => ({ conversations: [{ id: 'c1', title: 'New Chat', messages: [] }, { id: 'c2', title: 'Brief netter', messages: [] }], window: 100, more: false, before: null }),
        untitled: async () => 'Chat zonder titel',
    });
    const nl = serve('/api/me/files', dutch, { user: ANN, session: {} });
    try {
        const res = await nl.call('GET', '/api/me/files');
        assert.deepEqual(res.body.conversations.map((c) => c.title), ['Chat zonder titel', 'Brief netter']);
    } finally { nl.close(); }
});
