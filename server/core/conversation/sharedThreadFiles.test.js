// @typecheck strict
'use strict';

/**
 * Which chat files a shared thread lets a project member open (./sharedThreadFiles.mts): the keys a stored row names,
 * by who wrote the row, and the rule over them. The route over real stores is in
 * routes/storageProxy.sharedThread.test.js; this file pins the edges with the stores replaced.
 *
 * Run: cd server && node --test core/conversation/sharedThreadFiles.test.js
 */

const { test, beforeEach } = require('node:test');
const assert = require('node:assert/strict');

const { keysNamedIn, storedFileIndex, mayReadThreadFile, forgetThreadFileIndexes } = require('./sharedThreadFiles.mts');

/** storageStore.buildProxyUrl, as written there. */
const proxyUrl = (/** @type {string} */ key) => `/api/storage/file/${key.split('/').map(encodeURIComponent).join('/')}`;

const PICTURE = 'users/alice/images/web-0123.jpg';

test('a Markdown image, an A2UI prop and an absolute address name their key', () => {
    const text = [
        `![venue](${proxyUrl(PICTURE)})`,
        JSON.stringify({ component: 'Image', url: proxyUrl('users/alice/images/plan.png') }),
        `see https://beeflow.example${proxyUrl('users/alice/documents/report.docx')}?name=Report.docx`,
    ].join('\n');
    const found = keysNamedIn(text);
    const expected = ['users/alice/documents/report.docx', 'users/alice/images/plan.png', PICTURE];
    for (const k of expected) assert.ok(found.has(k), k);
    // The closing bracket of the Markdown may belong to a name as well, so that reading is kept too; nothing else is.
    assert.deepEqual([...found].filter((k) => !expected.includes(k)), [`${PICTURE})`]);
});

test('a name with a space, a percent sign or brackets comes back as the key it was minted from', () => {
    const names = ['users/alice/documents/50% off (1).pdf', 'users/alice/uploads/Überschrift.png'];
    const text = names.map((k) => `[file](${proxyUrl(k)})`).join(' ');
    const found = keysNamedIn(text);
    for (const k of names) assert.ok(found.has(k), k);
});

test('only chat files count: another folder, a shared asset, a traversal or a bare prefix names nothing', () => {
    const text = [
        proxyUrl('users/alice/notebooks/n1/page.png'),
        proxyUrl('shared/logo.png'),
        '/api/storage/file/users/alice/images/%2e%2e/secret.png',
        '/api/storage/file/users/alice/images/',
        '/api/storage/file/',
    ].join(' ');
    assert.deepEqual([...keysNamedIn(text)], []);
});

test('the rows of a thread are indexed by who wrote them; a row without an author is the owner\'s', () => {
    const index = storedFileIndex([
        { role: 'assistant', content: `![a](${proxyUrl(PICTURE)})` },
        { role: 'user', content: `look ${proxyUrl('users/alice/uploads/typed.pdf')}`, authorUserId: 'bob' },
        { role: 'user', content: 'hi', attachments: [{ name: 'b.png', storageKey: 'users/bob/uploads/b.png' }], authorUserId: 'bob' },
    ], 'alice');
    const alice = index.get('alice') ?? new Set();
    const bob = index.get('bob') ?? new Set();
    assert.ok(alice.has(PICTURE));
    assert.ok(!alice.has('users/alice/uploads/typed.pdf'), 'what bob typed is not alice\'s row');
    assert.ok(bob.has('users/alice/uploads/typed.pdf'));
    assert.ok(bob.has('users/bob/uploads/b.png'), 'a file field counts');
});

/**
 * Stores that answer one thread.
 * @param {{ access?: Partial<import('./sharedThreadFiles.mts').ThreadAccess> | null, messages?: unknown[], fail?: boolean }} [o]
 */
function fakeStores({ access = {}, messages = [{ role: 'assistant', content: `![a](${proxyUrl(PICTURE)})` }], fail = false } = {}) {
    const calls = { access: 0, read: 0 };
    /** @type {import('./sharedThreadFiles.mts').ThreadFileDeps} */
    const deps = {
        async resolveAccess(id) {
            calls.access++;
            if (access === null) return null;
            return { id, ownerId: 'alice', projectId: 'p1', sharedScope: 'project', isOwner: false, updatedAt: '2026-12-07T10:00:00Z', ...access };
        },
        async readMessages() {
            calls.read++;
            if (fail) throw Object.assign(new Error('project key unavailable'), { code: 'PROJECT_KEY_UNAVAILABLE' });
            return messages;
        },
    };
    return { deps, calls };
}

/** @param {Partial<import('./sharedThreadFiles.mts').ThreadFileRequest>} [over] */
const ask = (over = {}) => ({ key: PICTURE, viewerId: 'bob', conversationId: 'c1', type: 'direct', ...over });

beforeEach(() => forgetThreadFileIndexes());

test('a member of a project-shared thread may open the owner\'s file its rows name', async () => {
    const { deps } = fakeStores();
    assert.equal(await mayReadThreadFile(ask(), deps), true);
});

test('no thread named, a thread named in another shape, or an unknown kind: refused without a lookup', async () => {
    for (const over of [{ conversationId: undefined }, { conversationId: ['c1', 'c1'] }, { conversationId: '' }, { conversationId: 'x'.repeat(201) }, { type: undefined }, { type: 'notebook' }]) {
        const { deps, calls } = fakeStores();
        assert.equal(await mayReadThreadFile(ask(over), deps), false, JSON.stringify(over));
        assert.equal(calls.access, 0, JSON.stringify(over));
    }
});

test('a key that is no chat file is refused without a lookup', async () => {
    for (const key of ['shared/logo.png', 'users/alice/notebooks/n1/page.png', 'users/alice/library/d1/v1-x.docx', 'users/alice/images/../uploads/x.png']) {
        const { deps, calls } = fakeStores();
        assert.equal(await mayReadThreadFile(ask({ key }), deps), false, key);
        assert.equal(calls.access, 0, key);
    }
});

test('a thread the viewer may not read, or a private one, is refused without reading it', async () => {
    for (const access of [null, { sharedScope: 'private' }, { projectId: null }]) {
        const { deps, calls } = fakeStores({ access });
        assert.equal(await mayReadThreadFile(ask(), deps), false, JSON.stringify(access));
        assert.equal(calls.read, 0);
    }
});

test('a key the thread does not name is refused', async () => {
    const { deps } = fakeStores();
    assert.equal(await mayReadThreadFile(ask({ key: 'users/alice/uploads/salary.pdf' }), deps), false);
});

test('a key named only in a row somebody else wrote is refused; the writer\'s own file is not', async () => {
    const { deps } = fakeStores({ messages: [
        { role: 'user', content: `look ${proxyUrl('users/alice/uploads/salary.pdf')}`, authorUserId: 'mallory' },
        { role: 'assistant', content: `![m](${proxyUrl('users/mallory/images/web-9.jpg')})`, authorUserId: 'mallory' },
    ] });
    assert.equal(await mayReadThreadFile(ask({ key: 'users/alice/uploads/salary.pdf' }), deps), false);
    assert.equal(await mayReadThreadFile(ask({ key: 'users/mallory/images/web-9.jpg' }), deps), true);
});

test('a thread that cannot be opened shows nothing', async () => {
    const { deps } = fakeStores({ fail: true });
    assert.equal(await mayReadThreadFile(ask(), deps), false);
});

test('the pictures of one thread version are one read; a new version, or the owner, reads again', async () => {
    const two = [
        { role: 'assistant', content: `![a](${proxyUrl(PICTURE)}) ![b](${proxyUrl('users/alice/images/web-2.jpg')})` },
    ];
    const { deps, calls } = fakeStores({ messages: two });
    assert.equal(await mayReadThreadFile(ask(), deps), true);
    assert.equal(await mayReadThreadFile(ask({ key: 'users/alice/images/web-2.jpg' }), deps), true);
    assert.equal(calls.read, 1, 'one read for both pictures');
    assert.equal(calls.access, 2, 'the access check runs on every request');

    const later = fakeStores({ messages: two, access: { updatedAt: '2026-12-07T11:00:00Z' } });
    await mayReadThreadFile(ask(), later.deps);
    assert.equal(later.calls.read, 1, 'a write moved updated_at: read again');

    const owner = fakeStores({ messages: two, access: { isOwner: true } });
    await mayReadThreadFile(ask({ viewerId: 'alice' }), owner.deps);
    assert.equal(owner.calls.read, 1, 'the owner opens with her own key: her own read');
});

test('a failed read is not remembered', async () => {
    const broken = fakeStores({ fail: true });
    assert.equal(await mayReadThreadFile(ask(), broken.deps), false);
    const fixed = fakeStores();
    assert.equal(await mayReadThreadFile(ask(), fixed.deps), true);
    assert.equal(fixed.calls.read, 1);
});
