// @typecheck
'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
require('../../../testUtils/routeHarness').recordDb();
const { installFakeNc, resetFakeNc, json } = require('../../../integrations/nextcloudToolFakes');
const { pollNextcloudMail } = require('./nextcloudMail.mts');

test.afterEach(() => resetFakeNc());

function mailbox(reply, last) {
    const writes = [], guarded = [];
    const sub = { id: 's', userId: 'mail-owner', lastCursor: last == null ? null : JSON.stringify({ boxes: { 12: last } }) };
    const ctx = {
        store: () => ({
            getSubscription: async () => sub,
            updateSubscription: async (id, patch) => { writes.push(id); sub.lastCursor = patch.lastCursor; },
        }),
        ncScopeGuard: () => ({ guardedNcCall: async (name, args, who, run) => {
            guarded.push({ name, args, owner: who.userId });
            return run();
        } }),
        nextcloudMailTools: () => require('../../../integrations/nextcloudMailTools'),
    };
    const calls = installFakeNc(({ url, body, method }) => {
        const path = new URL(url).pathname;
        if (path.endsWith('/accounts')) return json(200, [{ accountId: 5 }]);
        if (path.endsWith('/mailboxes')) return json(200, [{ databaseId: 12, specialRole: 'inbox' }]);
        return reply(new URL(url), body, method);
    });
    return {
        poll: () => pollNextcloudMail(ctx, sub, {}),
        last: () => sub.lastCursor && JSON.parse(sub.lastCursor).boxes['12'],
        calls, guarded, writes,
    };
}

const msg = (id) => ({ databaseId: id, mailboxId: 12, subject: `subject ${id}`, dateInt: 1700000000 + id });
const range = (from, n) => Array.from({ length: n }, (_, i) => from + i);
const delta = (ids, vanished = []) => json(200, { newMessages: ids.map(msg), changedMessages: [], vanishedMessages: vanished });

test('first poll warms an uncached mailbox once and reads its actual first page before anchoring', async () => {
    let warm = false;
    const w = mailbox((_url, body) => {
        if (body.init) { warm = true; return delta([]); }
        return warm ? delta([51, 50]) : json(428, []);
    }, null);
    assert.deepEqual(await w.poll(), []);
    assert.equal(w.last(), 51);
    assert.deepEqual(w.calls.filter(c => c.method === 'POST').map(c => c.body.init), [false, true, false]);
    assert.equal(w.guarded.filter(c => c.name === 'nextcloud_mail_search' && c.owner === 'mail-owner').length, 1);
});

test('uses the mailbox position as the sync anchor and drains a shuffled burst oldest first', async () => {
    const ids = range(401, 63);
    const anchors = [];
    const w = mailbox((_url, body) => {
        const last = body.ids[0];
        anchors.push(last);
        return delta([...ids.filter(id => !last || id > last).reverse(), 463]);
    }, 400);
    const all = [];
    for (let i = 0; i < 3; i++) {
        const page = await w.poll();
        assert.ok(page.length <= 25);
        all.push(...page.map(e => e.messageId));
    }
    assert.deepEqual(anchors, [400, 425, 450]);
    assert.deepEqual(all, ids);
    assert.equal(w.last(), 463);
});

test('does not replay an old mailbox when the activation page is larger than the local limit', async () => {
    const w = mailbox(() => delta(range(43, 76)), null);
    assert.deepEqual(await w.poll(), []);
    assert.equal(w.last(), 118);
});

for (const last of [0, 19]) {
    test(`recovers more than 100 cached messages after ${last ? 'a deleted anchor' : 'an empty inbox'}`, async () => {
        const ids = range(20, 143);
        const w = mailbox((url, body, method) => {
            if (method === 'POST') return delta(ids.slice(-20).reverse(), last ? [last] : []);
            const params = url.searchParams;
            assert.equal(params.get('mailboxId'), '12');
            assert.equal(params.get('view'), 'singleton');
            const cursor = Number(params.get('cursor'));
            const page = ids.map(msg).reverse().filter(m => !cursor || m.dateInt < cursor);
            return json(200, page.slice(0, Number(params.get('limit'))));
        }, last);
        const page = await w.poll();
        assert.deepEqual(page.map(e => e.messageId), range(20, 25));
        assert.equal(w.last(), 44);
    });
}

for (const [what, status, value] of [
    ['incomplete', 202, { status: 'fail' }], ['not JSON', 200, '<html>Unavailable</html>'],
    ['unexpected shape', 200, { unexpected: [] }], ['unrelated mailbox', 200, { newMessages: [{ ...msg(10), mailboxId: 17 }] }],
]) {
    test(`an invalid response (${what}) cannot move the mail position`, async () => {
        const w = mailbox(() => json(Number(status), value), null);
        await assert.rejects(w.poll());
        assert.equal(w.writes.length, 0);
    });
}

test('a reply sharing the anchor second is included even if the incremental sync skipped that thread', async () => {
    const w = mailbox((url, _body, method) => {
        if (method === 'POST') return json(200, { newMessages: [], changedMessages: [msg(51)], vanishedMessages: [] });
        assert.equal(url.searchParams.get('filter'), 'start:1700000051');
        return json(200, [msg(51), { ...msg(52), dateInt: msg(51).dateInt }]);
    }, 51);
    assert.deepEqual((await w.poll()).map(m => m.messageId), [52]);
    assert.equal(w.last(), 52);
});

test('the cache page boundary includes every message sent in the same second', async () => {
    const rows = range(1, 140).map(id => ({ ...msg(id), dateInt: 1700000000 + Math.floor(id / 3) })).reverse();
    const w = mailbox((url, _body, method) => {
        if (method === 'POST') return delta(range(121, 20).reverse());
        const cursor = Number(url.searchParams.get('cursor'));
        return json(200, rows.filter(m => !cursor || m.dateInt < cursor).slice(0, 100));
    }, 0);
    assert.deepEqual((await w.poll()).map(m => m.messageId), range(1, 25));
    assert.equal(w.last(), 25);
});

for (const fault of ['failed', 'stalled', 'one timestamp']) {
    test(`${fault} cache page keeps the subscription at its confirmed position`, async () => {
        let reads = 0;
        const w = mailbox((_url, _body, method) => {
            if (method === 'POST') return delta(range(121, 20).reverse());
            if (++reads === 2 && fault === 'failed') return json(503, {});
            const rows = range(41, 100).reverse().map(msg);
            if (fault === 'one timestamp') rows.forEach(m => { m.dateInt = 1700000024; });
            return json(200, rows);
        }, 0);
        await assert.rejects(w.poll());
        assert.ok(reads <= 2, 'do not keep reading a page without progress');
        assert.equal(w.writes.length, 0);
    });
}
