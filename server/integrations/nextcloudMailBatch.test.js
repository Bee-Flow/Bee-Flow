// @typecheck
const test = require('node:test');
const assert = require('node:assert/strict');
const { pathToFileURL } = require('node:url');
const { executeNextcloudMailTool } = require('./nextcloudMailTools');
const { json, run } = require('./nextcloudToolTestHarness');
const db = require('../db');
const redis = db.getRedis();
redis?.disconnect();
const shared = new Map();
// Model Redis CAS over one shared keyspace, without using a running service.
test.mock.method(db, 'getRedis', () => ({
    get: async key => shared.get(key) ?? null,
    eval: async (_script, _count, key, before, after) => {
        if ((shared.get(key) ?? '') !== before) return 0;
        if (after) shared.set(key, after);
        else shared.delete(key);
        return 1;
    },
}));

const call = (name, args, handler) => run(executeNextcloudMailTool, 'nextcloud_mail_' + name, args, handler);
const row = id => ({ databaseId: id, dateInt: 9000 - id, mailboxId: 2, messageId: '<' + id + '@example.test>',
    from: [{ email: 'A@example.test' }], flags: { seen: false, flagged: false } });
const move = /** @type {const} */ ({ mailboxId: 2, destMailboxId: 3, action: 'move' });

test('move translates the public parameter and never retries a write after an error', async () => {
    const { out, calls } = await call('move', { messageId: 7, destMailboxId: 9 }, async (url, init) => {
        assert.ok(url.endsWith('/messages/7/move'));
        assert.equal(init.method, 'POST');
        assert.deepEqual(JSON.parse(init.body), { destFolderId: 9 });
        return { ...json(400, { data: { message: 'Bad folder', code: 'invalid' }, trace: 'private' }), headers: new Headers({ 'x-request-id': 'req-7' }) };
    });
    assert.equal(calls.length, 1);
    assert.equal(out.status, 400);
    assert.equal(out.requestId, 'req-7');
    assert.equal(out.apiResponse, 'Bad folder');
    assert.equal(out.code, 'invalid');
    assert.ok(!JSON.stringify(out).includes('private'));
});

test('search passes the Mail timestamp and preserves the filter and error headers', async () => {
    const args = { mailboxId: 2, query: 'from:alice', limit: 1 };
    const { out } = await call('search', args, async () => json(200, [row(3)]));
    assert.equal(out.nextCursor, 8997);
    const page = await call('search', { ...args, cursor: out.nextCursor }, async url => {
        const params = new URL(url).searchParams;
        assert.equal(params.get('cursor'), '8997');
        assert.equal(params.get('filter'), 'from:alice');
        return { ...json(500, { message: 'sensitive SQL' }), headers: new Headers({ 'x-request-id': 'req-8' }) };
    });
    assert.equal(page.out.requestId, 'req-8');
    assert.ok(!JSON.stringify(page.out).includes('SQL'));
});

test('aggregates thousands server-side, deduplicating overlapping timestamp boundaries', async () => {
    const rows = Array.from({ length: 2005 }, (_, i) => row(i + 1));
    const { out } = await call('stats', { mailboxId: 2 }, async url => {
        if (url.endsWith('/stats')) return json(200, { messages: rows.length });
        const cursor = Number(new URL(url).searchParams.get('cursor'));
        return json(200, rows.filter(r => !cursor || r.dateInt < cursor).slice(0, 100));
    });
    assert.equal(out.count, 2005);
    assert.equal(out.unread, 2005);
    assert.deepEqual(out.senders, [{ sender: 'a@example.test', count: 2005 }]);
    assert.equal(out.nextCursor, null);
    assert.equal(out.messages, undefined);
});

test('preview binds the selection and only confirmed moves are eligible for scoped undo', async () => {
    let source = [row(1), row(2)];
    const dest = [];
    const writes = [];
    async function mail(url, init) {
        if (!init.body) return json(200, url.includes('mailboxId=2') ? source : dest);
        writes.push([url.split('/').at(-2), JSON.parse(init.body).destFolderId]);
        if (url.endsWith('/2/move')) return json(400, { message: 'busy' });
        if (url.endsWith('/1/move')) {
            source = source.filter(item => item.databaseId !== 1);
            dest.push({ ...row(1), databaseId: 777, mailboxId: 3 });
        }
        return json(200, []);
    }
    const { out: plan } = await call('bulk', move, mail);
    const args = { ...move, dryRun: false, planId: plan.planId };
    source.push(row(3));
    assert.match((await call('bulk', args, mail)).out.error, /changed/);
    assert.deepEqual(writes, []);
    source.pop();
    const { out } = await call('bulk', args, mail);
    assert.equal(out.changed, 1);
    assert.equal(out.failures[0].id, 2);
    const undo = { ...move, undoToken: out.undoToken };
    assert.ok((await call('undo', { ...undo, mailboxId: 4 }, mail)).out.error);
    assert.equal((await call('undo', undo, mail)).out.changed, 1);
    assert.ok((await call('undo', undo, mail)).out.error);
    assert.deepEqual(writes, [['1', 3], ['2', 3], ['777', 2]]);
});

test('folder, tag, label, file, draft and sieve operations use Mail routes', async () => {
    const draft = { accountId: 2, subject: 'Hi', body: 'Hello' };
    for (const [name, args, method, path] of [
        ['create_folder', { accountId: 2, name: 'Work' }, 'POST', '/mailboxes'],
        ['folder', { mailboxId: 2, name: 'Work/Old', action: 'move' }, 'PATCH', '/mailboxes/2'],
        ['folder', { mailboxId: 2, action: 'delete', confirm: true }, 'DELETE', '/mailboxes/2'],
        ['label', { messageId: 3, action: 'add', imapLabel: '$Work' }, 'PUT', '/messages/3/tags/%24Work'],
        ['tag', { action: 'create', displayName: 'Work', color: '#abcdef' }, 'POST', '/tags'],
        ['copy', { messageId: 3, targetPath: '/Work' }, 'POST', '/messages/3/file'],
        ['draft', draft, 'POST', '/drafts'],
        ['draft', { ...draft, draftId: 6 }, 'PUT', '/drafts/6'],
        ['sieve', { accountId: 2, script: 'keep;', confirm: true }, 'PUT', '/sieve/active/2'],
    ]) {
        const { out, calls } = await call(name, args, async () => json(200, { data: { id: 6 } }));
        assert.equal(out.success, true);
        assert.equal(calls.length, 1);
        assert.equal(calls[0].method, method);
        assert.ok(calls[0].url.endsWith(path));
    }
});

test('thread reads bodies, confirmation gates stop destructive calls', async () => {
    const { out } = await call('thread', { messageId: 1 }, async url =>
        json(200, url.endsWith('/thread') ? [row(1), row(2)] : { body: 'Hello' }));
    assert.equal(out.messages.length, 2);
    assert.equal(out.messages[1].body, 'Hello');
    for (const name of ['folder', 'sieve', 'tag']) {
        const denied = await call(name, { action: 'delete', mailboxId: 2, tagId: 7, accountId: 2, script: 'keep;' }, assert.fail);
        assert.ok(denied.out.error);
    }
});

test('flag batches skip unchanged mail and undo restores only the flags Bee Flow changed', async () => {
    const rows = [row(1), row(2)];
    rows[1].flags.seen = true;
    const writes = [];
    async function mail(url, init) {
        if (!init.body) return json(200, rows);
        const payload = JSON.parse(init.body);
        writes.push(payload);
        Object.assign(rows[0].flags, payload.flags);
        assert.ok(url.endsWith('/1/flags'));
        return json(200, []);
    }
    const args = { mailboxId: 2, action: 'seen', value: true };
    const plan = await call('bulk', args, mail);
    assert.equal(plan.out.count, 1);
    const { out } = await call('bulk', { ...args, planId: plan.out.planId, dryRun: false }, mail);
    assert.equal((await call('undo', { mailboxId: 2, undoToken: out.undoToken }, mail)).out.changed, 1);
    assert.deepEqual(writes, [{ flags: { seen: true } }, { flags: { seen: false } }]);
});

test('Mail errors retain only bounded request IDs from headers or the response body', async () => {
    const valid = 'Az0_.:-'.padEnd(128, 'x');
    for (const id of [valid, valid + 'x', 'bad id', 'a/b', 'é', '']) {
        const { out } = await call('read', { messageId: 7 }, async () => ({
            ...json(400, {}), headers: new Headers({ 'x-request-id': id }),
        }));
        assert.equal(out.requestId, id === valid ? valid : null);
    }
    const { out } = await call('read', { messageId: 7 }, async () => json(400, { reqId: 'bad\nid' }));
    assert.equal(out.requestId, null);
});

test('undo retries only remaining moves, reconciles a lost response and denies concurrent and foreign claims', async () => {
    const { bulk, undo } = require('./nextcloudMailBatch.mts');
    const source = Array.from({ length: 8 }, (_, i) => row(i + 1));
    const destination = [];
    const restoredIds = [];
    let retry = false;
    let entered, release;
    const inside = new Promise(resolve => { entered = resolve; });
    const pass = new Promise(resolve => { release = resolve; });
    async function fetch(url, init) {
        if (!init.body) return json(200, url.includes('mailboxId=2') ? source : destination);
        const id = Number(url.split('/').at(-2));
        if (JSON.parse(init.body).destFolderId === 3) {
            const [message] = source.splice(source.findIndex(m => m.databaseId === id), 1);
            destination.push({ ...message, databaseId: id + 100, mailboxId: 3 });
            return json(200, []);
        }
        if (id === 101) {
            entered();
            await pass;
        }
        if (!retry && id > 105) return json(400, { message: 'busy' });
        const [message] = destination.splice(destination.findIndex(m => m.databaseId === id), 1);
        source.push({ ...message, mailboxId: 2, databaseId: id + 100 });
        restoredIds.push(id);
        if (!retry && id === 105) throw Error('Connection closed after provider write');
        return json(200, []);
    }
    const ctx = { userId: 'owner', uid: 'alice', baseUrl: 'https://nc.example.test', authError: 'Auth failed', fetch };
    const plan = await bulk(move, ctx);
    assert.ok('planId' in plan);
    const result = await bulk({ ...move, dryRun: false, planId: plan.planId }, ctx);
    assert.ok('undoToken' in result && result.undoToken);
    const { undoToken } = result;
    const args = { ...move, undoToken };
    assert.match((await undo(args, { ...ctx, userId: 'other' })).error, /Unknown/);
    const first = undo(args, ctx);
    await inside;
    assert.match((await undo(args, ctx)).error, /progress/);
    release();
    const partial = await first;
    assert.ok('changed' in partial && 'remaining' in partial);
    assert.equal(partial.changed, 4);
    assert.equal(partial.remaining, 4);
    retry = true;
    const final = await undo(args, ctx);
    assert.ok('changed' in final && 'success' in final);
    assert.equal(final.changed, 4);
    assert.equal(final.success, true);
    assert.deepEqual(restoredIds.sort(), [101, 102, 103, 104, 105, 106, 107, 108]);
    assert.match((await undo(args, ctx)).error, /Unknown/);
});

test('shared receipts span module instances and refuse expired claims', async (t) => {
    const writer = require('./nextcloudMailUndoReceipt.mts');
    const readerUrl = pathToFileURL(require.resolve('./nextcloudMailUndoReceipt.mts'));
    readerUrl.searchParams.set('worker', 'reader');
    const reader = /** @type {typeof writer} */ (await import(readerUrl.href));
    assert.notEqual(reader.claimUndo, writer.claimUndo);

    const token = await writer.rememberUndo('scope', ['entry']);
    assert.ok(token);
    const claim = await reader.claimUndo(token, 'scope');
    assert.ok(claim && 'receipt' in claim);
    assert.deepEqual(claim.receipt.changes, ['entry']);
    await claim.finish();

    const expiring = await writer.rememberUndo('scope', ['entry']);
    assert.ok(expiring);
    t.mock.method(Date, 'now', () => 10 ** 15);
    assert.equal(await reader.claimUndo(expiring, 'scope'), null);
});

test('undo of a filtered move from a large inbox needs only the destination', async () => {
    const source = Array.from({ length: 6000 }, (_, i) => row(i + 1));
    const dest = [];
    let unfilteredReads = 0;
    async function mail(url, opts) {
        const params = new URL(url).searchParams;
        if (!opts.body) {
            if (params.get('mailboxId') === '3') return json(200, dest);
            if (params.has('filter')) return json(200, source.slice(0, 8));
            unfilteredReads++;
            const cursor = Number(params.get('cursor'));
            return json(200, source.filter(m => !cursor || m.dateInt < cursor).slice(0, 100));
        }
        const id = Number(url.split('/').at(-2));
        if (JSON.parse(opts.body).destFolderId === 3) dest.push({ ...row(id), databaseId: id + 8000, mailboxId: 3 });
        return json(200, []);
    }
    const args = { ...move, query: 'example' };
    const plan = await call('bulk', args, mail);
    const { out } = await call('bulk', { ...args, planId: plan.out.planId, dryRun: false }, mail);
    const result = await call('undo', { ...move, undoToken: out.undoToken }, mail);
    assert.equal(result.out.changed, 8);
    assert.equal(unfilteredReads, 0);
});
