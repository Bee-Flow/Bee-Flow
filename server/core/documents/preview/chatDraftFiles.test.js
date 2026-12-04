/**
 * core/documents/preview/chatDraftFiles.mts — what a draft of a file in the composer is (its key, its kind) and the
 * sweep that deletes drafts nobody came back for after CHAT_DRAFT_FILE_TTL_HOURS.
 *
 * Run: cd server && node --test core/documents/preview/chatDraftFiles.test.js
 */
'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const D = require('./chatDraftFiles.mts');

const HOUR = 60 * 60 * 1000;

test('a draft key: the person\'s own drafts folder, when it was written, no file name', () => {
    const key = D.draftKey('ann', 'docx', 1_700_000_000_000, 'abc');
    assert.equal(key, 'users/ann/drafts/1700000000000-abc.docx');
    assert.equal(D.draftWrittenAt(key), 1_700_000_000_000);
    assert.ok(D.isDraftOf(key, 'ann'));
    assert.ok(!D.isDraftOf(key, 'bob'));
    assert.ok(!D.isDraftOf('users/ann/uploads/1-a.docx', 'ann'));
});

test('only Word, Excel and PowerPoint, and the name and the declared kind must agree', () => {
    assert.equal(D.draftExtension('Brief.DOCX', D.DRAFT_MIMES.docx), 'docx');
    assert.equal(D.draftExtension('Brief.docx', D.DRAFT_MIMES.pptx), null);
    assert.equal(D.draftExtension('Offer.pdf', 'application/pdf'), null);
    assert.equal(D.draftExtension('macro.docm', D.DRAFT_MIMES.docx), null);
});

test('the sweep deletes drafts older than the set hours and keeps the rest; 0 hours keeps them all', async () => {
    const now = 1_700_000_000_000;
    const old = D.draftKey('ann', 'pptx', now - 25 * HOUR, 'old');
    const fresh = D.draftKey('ann', 'pptx', now - 2 * HOUR, 'new');
    const deleted = [];
    const rows = new Map([['ann', [old, fresh]]]);
    const index = {
        add: async () => [],
        remove: async (userId, key) => { rows.set(userId, rows.get(userId).filter((k) => k !== key)); },
        all: async () => [...rows].map(([userId, keys]) => ({ userId, keys })),
    };
    const storage = { isAvailable: () => true, deleteFile: async (key) => { deleted.push(key); } };
    assert.equal(await D.sweepStaleChatDrafts({ storage, index, now, env: { CHAT_DRAFT_FILE_TTL_HOURS: '0' } }), 0);
    assert.equal(await D.sweepStaleChatDrafts({ storage, index, now, env: {} }), 1);
    assert.deepEqual(deleted, [old]);
    assert.deepEqual(rows.get('ann'), [fresh]);
    // With previews: the swept draft's previews go with it.
    rows.set('ann', [old]);
    const removed = [];
    const previews = { hash: async (key) => `hash-of-${key}`, remove: async (userId, hash) => { removed.push([userId, hash]); } };
    assert.equal(await D.sweepStaleChatDrafts({ storage, index, now, env: {}, previews }), 1);
    assert.deepEqual(removed, [['ann', `hash-of-${old}`]]);
});

test('the index in config rows: added oldest first, the oldest past the limit handed back, an empty row removed', async () => {
    const config = new Map();
    const store = {
        mutateConfig: async (key, fn) => { const next = fn(config.has(key) ? config.get(key) : null); config.set(key, next); return next; },
        getConfigFresh: async (key) => config.get(key) ?? null,
        deleteConfig: async (key) => { config.delete(key); },
        listKeysWithPrefix: async (prefix) => [...config.keys()].filter((k) => k.startsWith(prefix)),
    };
    const index = D.configDraftIndex(store);
    const a = D.draftKey('ann', 'docx', 1000, 'a');
    const b = D.draftKey('ann', 'docx', 2000, 'b');
    const c = D.draftKey('ann', 'docx', 3000, 'c');
    assert.deepEqual(await index.add('ann', b, 2), []);
    assert.deepEqual(await index.add('ann', a, 2), []);
    assert.deepEqual(await index.add('ann', c, 2), [a]);
    assert.deepEqual(await index.all(), [{ userId: 'ann', keys: [b, c] }]);
    await index.remove('ann', b);
    await index.remove('ann', c);
    assert.deepEqual(await index.all(), []);
});
