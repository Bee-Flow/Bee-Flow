// @typecheck strict
'use strict';
/**
 * Nextcloud Mail tools against a fake Nextcloud: ids, bodies, flags and error
 * wording (issue 189).
 * Run: cd server && node --test integrations/nextcloudMailTools.test.js
 */
const test = require('node:test');
const assert = require('node:assert');

const { executeNextcloudMailTool } = require('./nextcloudMailTools');
const { classifyNextcloudError } = require('../utils/nextcloudErrorClassifier');

const { json, run } = require('./nextcloudToolTestHarness');

test('a vanished message does not hide the rest of its thread page', async () => {
    const ids = Array.from({ length: 12 }, (_, i) => ({ databaseId: i + 1 }));
    const { out } = await run(executeNextcloudMailTool, 'nextcloud_mail_thread', { messageId: 1 }, async (/** @type {string} */ url) => {
        if (url.endsWith('/thread')) return json(200, ids);
        const id = Number(url.match(/messages\/(\d+)\/body$/)?.[1]);
        return id === 2 ? json(404, {}) : json(200, { databaseId: id, body: 'Synthetic message' });
    });
    assert.deepStrictEqual(out.messages.map((/** @type {{ id: number }} */ m) => m.id), [1, 3, 4, 5, 6, 7, 8, 9, 10]);
    assert.deepStrictEqual(out.missingMessageIds, [2]);
    assert.strictEqual(out.nextOffset, 10);
});

test('thread details still fail on authorization or provider errors', async () => {
    for (const status of [401, 403, 503]) {
        const { out, calls } = await run(executeNextcloudMailTool, 'nextcloud_mail_thread', { messageId: 1 }, async (/** @type {string} */ url) => {
            if (url.endsWith('/thread')) return json(200, [{ databaseId: 1 }, { databaseId: 2 }]);
            return json(status, {});
        });
        assert.ok(out.error, `HTTP ${status}`);
        assert.strictEqual(calls.length, 2);
    }
});

// ── Mail ────────────────────────────────────────────────────────────────
test('mail_search returns the database id, keeps the header, and reads the attachment flag', async () => {
    const msg = {
        databaseId: 77,
        id: '<abc@example.test>',
        messageId: '<abc@example.test>',
        subject: 'Hi',
        flags: { hasAttachments: true },
        hasAttachments: false,
    };
    const { out } = await run(executeNextcloudMailTool, 'nextcloud_mail_search', { mailboxId: 3 }, async () => json(200, { newMessages: [msg] }));
    assert.strictEqual(out.messages[0].id, 77);
    assert.strictEqual(out.messages[0].messageIdHeader, '<abc@example.test>');
    assert.strictEqual(out.messages[0].hasAttachments, true);
});

test('mail_read turns an HTML body into text without script or style content', async () => {
    const html = '<html><head><style>p{color:red}</style></head><body><script>alert(1)</script><p>Hello <b>there</b></p><div>Second line</div></body></html>';
    const { out } = await run(executeNextcloudMailTool, 'nextcloud_mail_read', { messageId: 5 }, async () => json(200, { id: 5, body: html, hasHtmlBody: true }));
    assert.ok(!/[<>]|alert|color:red/.test(out.body), out.body);
    assert.match(out.body, /Hello \*\*there\*\*/);
    assert.match(out.body, /Second line/);
});

test('mail_read prefers the plain part and leaves a plain body alone', async () => {
    const a = await run(executeNextcloudMailTool, 'nextcloud_mail_read', { messageId: 5 }, async () => json(200, { body: '<p>x</p>', bodyPlain: 'plain x', hasHtmlBody: true }));
    assert.strictEqual(a.out.body, 'plain x');
    const b = await run(executeNextcloudMailTool, 'nextcloud_mail_read', { messageId: 5 }, async () => json(200, { body: 'a < b and c > d' }));
    assert.strictEqual(b.out.body, 'a < b and c > d');
});

test('mail_read returns the numeric id, not the header', async () => {
    const { out } = await run(executeNextcloudMailTool, 'nextcloud_mail_read', { messageId: 5 },
        async () => json(200, { id: '<h@example.test>', messageId: '<h@example.test>', databaseId: 5, body: 'x' }));
    assert.strictEqual(out.id, 5);
    assert.strictEqual(out.messageIdHeader, '<h@example.test>');
});

test('configured mail accounts include manual and managed mailboxes, independent of OAuth status', async () => {
    const accounts = [
        { accountId: 7, provisioningId: null, emailAddress: 'manual@example.test' },
        { id: 8, provisioningId: 4, name: 'Team' },
        { id: 9, oauthNeedsReauth: true },
    ];
    const { out } = await run(executeNextcloudMailTool, 'nextcloud_mail_list_accounts', {}, async () => json(200, accounts));
    assert.deepStrictEqual(out, { count: 3, accounts: [
        { id: 7, email: 'manual@example.test', displayName: 'manual@example.test', provisioned: false, oauthNeedsReauth: false },
        { id: 8, email: null, displayName: 'Team', provisioned: true, oauthNeedsReauth: false },
        { id: 9, email: null, displayName: null, provisioned: false, oauthNeedsReauth: true },
    ] });
});

test('a malformed Mail response is never reported as a successful empty check', async () => {
    for (const [tool, args, empty, malformed] of /** @type {const} */ ([
        ['list_accounts', {}, [], '<html>Sign in</html>'],
        ['list_accounts', {}, [], [{ accountId: '' }]],
        ['list_accounts', {}, [], [{ id: 1, error: 'Could not load account' }]],
        ['list_mailboxes', { accountId: 2 }, { mailboxes: [] }, { mailboxes: [null] }],
        ['list_mailboxes', { accountId: 2 }, [], [{ id: 'SU5CT1g=' }]],
        ['list_mailboxes', { accountId: 2 }, [], { mailboxes: [], error: 'Unavailable' }],
        ['search', { mailboxId: 4 }, { newMessages: [] }, { message: 'Please log in' }],
        ['search', { mailboxId: 4 }, [], [{ id: '<only-a-header@example.test>' }]],
        ['search', { mailboxId: 4 }, [], { newMessages: [], error: 'Could not sync' }],
        ['search', { mailboxId: 4 }, [], [{ id: 4, error: 'Could not load message' }]],
    ])) {
        const check = (/** @type {unknown} */ data) => run(executeNextcloudMailTool, 'nextcloud_mail_' + tool, args, async () => json(200, data));
        assert.strictEqual((await check(empty)).out.count, 0);
        const { out } = await check(malformed);
        assert.match(out.error, /Unexpected Mail/);
        assert.strictEqual(out.count, undefined);
    }
});

test('mail_read requires a body or attachments and rejects success envelopes carrying errors', async () => {
    const read = (/** @type {unknown} */ data) => run(executeNextcloudMailTool, 'nextcloud_mail_read', { messageId: 5 }, async () => json(200, data));
    for (const data of [{}, [], { error: 'Not available', body: '' }, { body: 42, attachments: {} }]) {
        assert.match((await read(data)).out.error, /Unexpected Mail/);
    }
    assert.strictEqual((await read({ body: null, attachments: [{ id: 'a' }] })).out.attachments[0].id, 'a');
});

test('mail_list_mailboxes uses explicit roles then the reserved INBOX name, never a display label', async () => {
    const boxes = [
        { databaseId: 1, name: 'INBOX', specialRole: [] },
        { databaseId: 2, name: 'Sent', specialRole: 'sent' },
        { databaseId: 3, name: 'Old', specialUse: ['\\Archive'] },
        { databaseId: 4, name: 'InBoX', specialRole: 0 },
        { databaseId: 5, name: 'INBOX.Archive', displayName: 'Inbox', specialRole: 0 },
        { databaseId: 6, name: 'INBOX', specialRole: [], specialUse: ['\\Sent'] },
    ];
    const { out } = await run(executeNextcloudMailTool, 'nextcloud_mail_list_mailboxes', { accountId: 1 }, async () => json(200, { mailboxes: boxes }));
    assert.deepStrictEqual(out.mailboxes.map((/** @type {{ specialRole?: unknown }} */ m) => m.specialRole), ['inbox', 'sent', 'archive', 'inbox', null, 'sent']);
    assert.ok(out.mailboxes.every((/** @type {object} */ m) => !('totalMessages' in m)));
});

test('mail errors: 403 is a permission error, 400 and 409 are explained, a timeout names the fix', async () => {
    const status = async (/** @type {number} */ s) => (await run(executeNextcloudMailTool, 'nextcloud_mail_read', { messageId: 1 }, async () => json(s, {}))).out.error;
    assert.match(await status(403), /Permission denied for mail read/);
    assert.match(await status(400), /Check the accountId/);
    assert.match(await status(409), /syncing/);
    assert.match(await status(404), /Not found for mail read/);
    const t = await run(executeNextcloudMailTool, 'nextcloud_mail_search', { mailboxId: 1 }, async () => { throw Object.assign(new Error('t'), { name: 'TimeoutError' }); });
    assert.match(t.out.error, /timed out.*query/);
});

test('the classifier knows a Mail search timeout and ignores unrelated "mail" wording', () => {
    const t = classifyNextcloudError({ error: 'Mail search timed out: the mailbox is large.' });
    assert.strictEqual(t.code, 'TIMEOUT');
    assert.match(t.remediation, /query/);
    const files = classifyNextcloudError({ error: 'Permission denied for read of /Documents/mail merge.docx' });
    assert.match(files.message, /file or folder/);
});

test('the classifier does not give Mail errors the Files advice', async () => {
    const { out } = await run(executeNextcloudMailTool, 'nextcloud_mail_read', { messageId: 1 }, async () => json(403, {}));
    const c = classifyNextcloudError(out);
    assert.doesNotMatch(c.message, /file or folder/);
    assert.doesNotMatch(c.remediation, /Share the folder/);
    assert.match(c.message, /mail/i);
});


// ── Attachment size cap (TOOL_FILE_MAX_BYTES) ───────────────────────────
function binaryReply(/** @type {Buffer} */ buf, headers = {}) {
    return { ok: true, status: 200, headers: new Headers(headers), text: async () => buf.toString(), arrayBuffer: async () => Uint8Array.from(buf).buffer };
}

test('mail_read_attachment refuses an attachment over TOOL_FILE_MAX_BYTES and names the variable', async () => {
    const prev = process.env.TOOL_FILE_MAX_BYTES;
    process.env.TOOL_FILE_MAX_BYTES = String(1024 * 1024);
    try {
        const { out } = await run(executeNextcloudMailTool, 'nextcloud_mail_read_attachment', { messageId: 5, attachmentId: 'a1', filename: 'big.txt' },
            async () => binaryReply(Buffer.alloc(2 * 1024 * 1024, 97), { 'content-type': 'text/plain', 'content-length': String(2 * 1024 * 1024) }));
        assert.match(out.error, /TOOL_FILE_MAX_BYTES/);
        assert.match(out.error, /2\.0 MB/);
        assert.strictEqual(out.content, undefined);
    } finally {
        if (prev === undefined) delete process.env.TOOL_FILE_MAX_BYTES; else process.env.TOOL_FILE_MAX_BYTES = prev;
    }
});

test('mail_read_attachment still reads a 1 MB text attachment under the default cap', async () => {
    const { out } = await run(executeNextcloudMailTool, 'nextcloud_mail_read_attachment', { messageId: 5, attachmentId: 'a1', filename: 'ok.txt' },
        async () => binaryReply(Buffer.alloc(1024 * 1024, 97), { 'content-type': 'text/plain' }));
    assert.strictEqual(out.error, undefined);
    assert.strictEqual(out.size, 1024 * 1024);
});

test('the dispatcher: an unknown name, missing arguments, set_flags and save_attachment', async () => {
    const ok = async () => json(200, {});
    assert.deepStrictEqual((await run(executeNextcloudMailTool, 'nextcloud_mail_nope', {}, ok)).out, { error: 'Unknown Nextcloud Mail tool: nextcloud_mail_nope' });
    assert.deepStrictEqual((await run(executeNextcloudMailTool, 'nextcloud_mail_move', { messageId: 1 }, ok)).out, { error: 'messageId and destMailboxId are required' });
    assert.deepStrictEqual((await run(executeNextcloudMailTool, 'nextcloud_mail_set_flags', { messageId: 1 }, ok)).out, { error: 'at least one flag (seen/flagged/junk) must be provided' });
    const flagged = await run(executeNextcloudMailTool, 'nextcloud_mail_set_flags', { messageId: 1, seen: 1 }, ok);
    assert.deepStrictEqual([flagged.out, flagged.calls[0].method], [{ success: true, messageId: 1, flags: { seen: true } }, 'PUT']);
    const saved = await run(executeNextcloudMailTool, 'nextcloud_mail_save_attachment', { messageId: 1, attachmentId: 'a', targetPath: '/X' }, async () => json(409, {}));
    assert.match(saved.out.error, /^Target folder doesn't exist: \/X/);
});
