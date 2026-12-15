// @typecheck strict
'use strict';
/**
 * nextcloud_mail_search reads the Mail cache (GET /api/messages) so parallel
 * searches no longer lock each other out with 409, retries a mailbox that a
 * running sync holds, and falls back to a full sync for an uncached mailbox.
 * Run: cd server && node --test integrations/nextcloudMailSearch.test.js
 */
const test = require('node:test');
const assert = require('node:assert');

const { fetchMailSearch, toMailFilter } = require('./nextcloudMailSearch.mts');
const { executeNextcloudMailTool } = require('./nextcloudMailTools');
const { json, run } = require('./nextcloudToolTestHarness');

const BASE = 'https://nc.example.test';
const noWait = async () => {};
const NOT_CACHED = { status: 'fail', data: { message: 'mailbox 5 is not cached', type: 'OCA\\Mail\\Exception\\MailboxNotCachedException' } };
const LOCKED = { status: 'fail', data: { message: '5 is already being synced', type: 'OCA\\Mail\\Exception\\MailboxLockedException' } };

/** @param {(url: string, init: Record<string, unknown>) => unknown} handler */
function fakeFetch(handler) {
    /** @type {{ url: string, method: string, body?: unknown }[]} */
    const calls = [];
    const fetch = async (/** @type {string} */ url, /** @type {Record<string, unknown>} */ init = {}) => {
        calls.push({ url, method: String(init.method || 'GET'), body: init.body });
        return /** @type {any} */ (handler(url, init));
    };
    return { calls, fetch };
}

test('an incremental poll keeps its boundary through a busy sync and accepts an empty delta', async () => {
    let busy = true;
    const { calls, fetch } = fakeFetch(() => {
        if (busy) { busy = false; return json(202, {}); }
        return json(200, { newMessages: [] });
    });
    const result = await fetchMailSearch({ mailboxId: 3, pollAfterId: 45, limit: 75 },
        { baseUrl: BASE, fetch }, { wait: noWait });
    assert.deepStrictEqual(calls.map(c => c.method), ['POST', 'POST']);
    for (const call of calls) assert.deepStrictEqual(JSON.parse(String(call.body)), {
        ids: [45], lastMessageTimestamp: null, init: false, sortOrder: 'newest', view: 'singleton',
    });
    assert.deepStrictEqual(result.body, { newMessages: [] });
});

test('the tool searches the message cache with the filter, not the locking /sync endpoint', async () => {
    const { out, calls } = await run(executeNextcloudMailTool, 'nextcloud_mail_search', { mailboxId: 85, query: 'Azure AD', limit: 10 },
        async () => json(200, [{ databaseId: 9, subject: 'Azure AD sign-in' }]));
    assert.strictEqual(calls.length, 1);
    assert.strictEqual(calls[0].method, 'GET');
    const url = new URL(calls[0].url);
    assert.strictEqual(url.pathname, '/index.php/apps/mail/api/messages');
    assert.strictEqual(url.searchParams.get('mailboxId'), '85');
    assert.strictEqual(url.searchParams.get('filter'), 'subject:Azure%20AD from:Azure%20AD to:Azure%20AD match:anyof');
    assert.strictEqual(url.searchParams.get('limit'), '10');
    assert.strictEqual(url.searchParams.get('view'), 'singleton');
    assert.deepStrictEqual(out.messages.map((/** @type {{ id: number }} */ m) => m.id), [9]);
});

test('no query (the newest messages, as the mail trigger asks) syncs first, so new mail is there', async () => {
    const { calls, fetch } = fakeFetch(() => json(200, { newMessages: [{ databaseId: 2 }] }));
    const res = await fetchMailSearch({ mailboxId: 1, limit: 25 }, { baseUrl: BASE, fetch }, { wait: noWait });
    assert.deepStrictEqual(calls.map(c => [c.method, new URL(c.url).pathname]), [['POST', '/index.php/apps/mail/api/mailboxes/1/sync']]);
    assert.deepStrictEqual(JSON.parse(String(calls[0].body)), { ids: [], lastMessageTimestamp: null, init: true, sortOrder: 'newest' });
    assert.strictEqual(res.status, 200);
});

test('a request for the latest message takes one regular sync when Mail can return its first page', async () => {
    const { calls, fetch } = fakeFetch(() => json(200, { newMessages: [{ databaseId: 55 }] }));
    const res = await fetchMailSearch({ mailboxId: 5, limit: 1 }, { baseUrl: BASE, fetch }, { wait: noWait });
    assert.strictEqual(calls.length, 1);
    assert.deepStrictEqual(JSON.parse(String(calls[0].body)), { ids: [], lastMessageTimestamp: null, init: false, sortOrder: 'newest' });
    assert.deepStrictEqual(res.body, { newMessages: [{ databaseId: 55 }] });
});

test('a cold inbox still returns the latest message when the Mail UI shows oldest first', async () => {
    const latest = { databaseId: 55, dateInt: 1770000300 };
    const replies = [json(428, []), json(200, { newMessages: [] }), json(200, { newMessages: [latest] })];
    const { calls, fetch } = fakeFetch(url => url.endsWith('/sync') ? replies.shift() : json(200, [{ databaseId: 1 }]));
    const res = await fetchMailSearch({ mailboxId: 5, limit: 1 }, { baseUrl: BASE, fetch }, { wait: noWait });
    assert.deepStrictEqual(calls.map(c => JSON.parse(String(c.body)).init), [false, true, false]);
    assert.equal(JSON.parse(String(calls[2].body)).sortOrder, 'newest');
    assert.deepStrictEqual(res.body, { newMessages: [latest] });
});

test('a sync that only populates the cache reads the actual messages once, including mail already seen', async () => {
    const messages = [{ databaseId: 55, dateInt: 1770000300, flags: { seen: true } }, { databaseId: 9, dateInt: 1770000200, flags: { seen: false } }];
    const { out, calls } = await run(executeNextcloudMailTool, 'nextcloud_mail_search', { mailboxId: 85, limit: 1 },
        async (/** @type {string} */ url) => json(200, url.endsWith('/sync') ? { newMessages: [], changedMessages: [] } : messages));
    assert.deepStrictEqual(calls.map(c => c.method), ['POST', 'GET']);
    const url = new URL(calls[1].url);
    assert.strictEqual(url.pathname, '/index.php/apps/mail/api/messages');
    assert.deepStrictEqual(Object.fromEntries(url.searchParams), { mailboxId: '85', limit: '1', view: 'singleton' });
    assert.strictEqual(out.count, 1);
    assert.strictEqual(out.messages[0].id, 55);
    assert.strictEqual(out.messages[0].flags.seen, true);
});

test('the most recent message can be in a later batch and already read', async () => {
    const newMessages = [
        { databaseId: 7, dateInt: 1770000100, flags: { seen: false } },
        { databaseId: 9, dateInt: 1770000000, flags: { seen: false } },
        { databaseId: 42, dateInt: 1770000900, flags: { seen: true } },
        { databaseId: 44, dateInt: 1770000200, flags: { seen: false } },
    ];
    const { out, calls } = await run(executeNextcloudMailTool, 'nextcloud_mail_search', { mailboxId: 85, limit: 1 },
        async () => json(200, { newMessages }));
    assert.strictEqual(calls.length, 1);
    assert.strictEqual(out.count, 1);
    assert.strictEqual(out.messages[0].id, 42);
});

test('the newest-messages sync is retried too when the mailbox is locked, then an empty page is confirmed', async () => {
    let n = 0;
    const { calls, fetch } = fakeFetch(url => (++n < 2 ? json(409, LOCKED) : json(200, url.endsWith('/sync') ? { newMessages: [] } : [])));
    const res = await fetchMailSearch({ mailboxId: 1, limit: 25 }, { baseUrl: BASE, fetch }, { delays: [1], wait: noWait });
    assert.strictEqual(res.status, 200);
    assert.deepStrictEqual(calls.map(c => c.method), ['POST', 'POST', 'GET']);
    assert.deepStrictEqual(res.body, []);
});

test('a search keeps its filter and limit when an uncached mailbox needs an initial sync and a new read', async () => {
    for (const status of [400, 428]) {
        const replies = [json(status, NOT_CACHED), json(200, { newMessages: [] }), json(200, [{ databaseId: 3 }])];
        const { calls, fetch } = fakeFetch(() => replies.shift());
        const res = await fetchMailSearch({ mailboxId: 5, query: 'is:unread', limit: 8 }, { baseUrl: BASE, fetch }, { wait: noWait });
        assert.deepStrictEqual(calls.map(c => c.method), ['GET', 'POST', 'GET']);
        assert.strictEqual(calls[0].url, calls[2].url);
        assert.strictEqual(new URL(calls[2].url).searchParams.get('filter'), 'is:unread');
        assert.deepStrictEqual(res.body, [{ databaseId: 3 }]);
    }
});

test('an unfinished sync is retried within the budget and never treated as an empty inbox', async () => {
    const { calls, fetch } = fakeFetch(() => json(202, []));
    const res = await fetchMailSearch({ mailboxId: 5, limit: 8 }, { baseUrl: BASE, fetch }, { delays: [1, 2], wait: noWait });
    assert.deepStrictEqual(calls.map(c => c.method), ['POST', 'POST', 'POST']);
    assert.strictEqual(res.status, 202);
});

test('a failed sync never reads stale mail, and a failed page read never becomes a clean empty result', async () => {
    for (const syncFails of [true, false]) {
        const { calls, fetch } = fakeFetch(url => !syncFails && url.endsWith('/sync') ? json(200, { newMessages: [] }) : json(403, {}));
        const res = await fetchMailSearch({ mailboxId: 5, limit: 8 }, { baseUrl: BASE, fetch }, { wait: noWait });
        assert.strictEqual(res.status, 403);
        assert.strictEqual(calls.length, syncFails ? 1 : 2);
    }
});

test('a mailbox locked by a running sync is retried after a wait, then answers', async () => {
    let n = 0;
    const { calls, fetch } = fakeFetch(() => (++n < 3 ? json(409, LOCKED) : json(200, [{ databaseId: 1 }])));
    /** @type {number[]} */
    const waits = [];
    const res = await fetchMailSearch({ mailboxId: 5, query: 'x', limit: 5 }, { baseUrl: BASE, fetch },
        { delays: [10, 20, 30], wait: async (ms) => { waits.push(ms); } });
    assert.strictEqual(res.status, 200);
    assert.strictEqual(calls.length, 3);
    assert.deepStrictEqual(waits, [10, 20]);
});

test('a mailbox that stays locked gives up after the last retry with the 409', async () => {
    const { calls, fetch } = fakeFetch(() => json(409, LOCKED));
    const res = await fetchMailSearch({ mailboxId: 5, query: 'x', limit: 5 }, { baseUrl: BASE, fetch }, { delays: [1, 1], wait: noWait });
    assert.strictEqual(res.status, 409);
    assert.strictEqual(calls.length, 3);
});

test('an uncached mailbox falls back to one full sync with the query', async () => {
    const { calls, fetch } = fakeFetch((url) => (url.includes('/sync') ? json(200, { newMessages: [{ databaseId: 4 }] }) : json(400, NOT_CACHED)));
    const res = await fetchMailSearch({ mailboxId: 5, query: 'Entra', limit: 5 }, { baseUrl: BASE, fetch }, { wait: noWait });
    assert.strictEqual(res.status, 200);
    assert.deepStrictEqual(calls.map(c => c.method), ['GET', 'POST']);
    assert.match(calls[1].url, /\/mailboxes\/5\/sync$/);
    assert.deepStrictEqual(JSON.parse(String(calls[1].body)), { ids: [], lastMessageTimestamp: null, init: true, sortOrder: 'newest', query: 'subject:Entra from:Entra to:Entra match:anyof' });
});

test('another 400 is not mistaken for an uncached mailbox and keeps the id advice', async () => {
    const { calls, fetch } = fakeFetch(() => json(400, { status: 'fail', data: { message: 'bad', type: 'OCA\\Mail\\Exception\\ClientException' } }));
    const res = await fetchMailSearch({ mailboxId: 5, query: 'x', limit: 5 }, { baseUrl: BASE, fetch }, { wait: noWait });
    assert.strictEqual(res.status, 400);
    assert.strictEqual(calls.length, 1);
    const { out } = await run(executeNextcloudMailTool, 'nextcloud_mail_search', { mailboxId: 5, query: 'x' }, async () => json(400, {}));
    assert.match(out.error, /Check the accountId/);
});

test('free text becomes the Mail UI search (Mail ignores words without key:)', () => {
    assert.strictEqual(toMailFilter('Entra'), 'subject:Entra from:Entra to:Entra match:anyof');
    assert.strictEqual(toMailFilter('single sign-on'), 'subject:single%20sign-on from:single%20sign-on to:single%20sign-on match:anyof');
    assert.strictEqual(toMailFilter(''), '');
    assert.strictEqual(toMailFilter(undefined), '');
});

test('operators pass through encoded; free text next to them narrows the subject', () => {
    assert.strictEqual(toMailFilter('from:pim@example.test'), 'from:pim%40example.test');
    assert.strictEqual(toMailFilter('subject:"single sign-on" is:unread'), 'subject:single%20sign-on is:unread');
    assert.strictEqual(toMailFilter('from:pim azure'), 'from:pim subject:azure match:allof');
    assert.strictEqual(toMailFilter('has:attachment invoice'), 'flags:attachments subject:invoice from:invoice to:invoice match:anyof');
    assert.strictEqual(toMailFilter('Re: offerte'), 'subject:Re%3A%20offerte from:Re%3A%20offerte to:Re%3A%20offerte match:anyof');
    assert.strictEqual(toMailFilter('azure match:allof'), 'match:allof subject:azure from:azure to:azure');
});
