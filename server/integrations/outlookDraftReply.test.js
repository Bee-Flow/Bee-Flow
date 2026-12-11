/**
 * outlook_create_draft (Graph mocked) and outlook_reply_in_thread.
 *
 * Run: node --test integrations/outlookDraftReply.test.js
 */

const { test, beforeEach, after } = require('node:test');
const assert = require('node:assert');
require('../boot/featureModules'); // outlook_create_draft reaches the draft service by name

const GRAPH = 'https://graph.microsoft.com/v1.0';
const calls = [];
const ORIGINAL = {
    conversationId: 'C1', subject: 'Offer', from: { emailAddress: { address: 'ann@ext.com' } }, internetMessageHeaders: [],
    toRecipients: [{ emailAddress: { address: 'me@corp.nl' } }, { emailAddress: { address: 'bob@corp.nl' } }],
    ccRecipients: [{ emailAddress: { address: 'cy@ext.com' } }],
};
let original = { ...ORIGINAL };
let refuseHeaders = false;
let refuseWrites = false; // Graph answers 403 on every draft write (createReply, POST /messages)

// A fake Graph behind the global fetch: records every request, answers the reads the tools make.
const realFetch = global.fetch;
global.fetch = async (url, init = {}) => {
    const path = String(url).slice(GRAPH.length);
    calls.push({ path, method: init.method || 'GET', body: init.body ? JSON.parse(init.body) : null });
    const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
    if (refuseHeaders && /\/reply$/.test(path) && /internetMessageHeaders/.test(String(init.body))) return json({ error: { code: 'ErrorInvalidProperty', message: 'no' } }, 400);
    if (refuseWrites && /\/createReply$/.test(path)) return json({ error: { code: 'ErrorAccessDenied', message: 'Access is denied.' } }, 403);
    if (/\/createReply$/.test(path)) return json({ id: 'RD1' });
    if (/^\/me\?/.test(path)) return json({ mail: 'me@corp.nl' });
    if (/^\/(me|users\/[^/]+)\/messages\/[^/]+\?\$select=(subject|conversationId)/.test(path)) return json(original);
    return json({});
};
after(() => { global.fetch = realFetch; });

const { executeOutlookTool, OUTLOOK_TOOLS } = require('./outlookTools');
// The draft service's own Graph client (token blob, no session) is replaced by property, not through the module system.
const providerClients = require('../utils/emailProviderClients');
const graphCalls = [];
providerClients.graphFetchFromTokens = async (tokens, onRefresh, path, opts = {}) => {
    graphCalls.push({ path, method: opts.method || 'GET', body: opts.body ? JSON.parse(opts.body) : null, scope: tokens.scope });
    if (refuseWrites && opts.method === 'POST') throw Object.assign(new Error('Graph API 403: {"error":{"code":"ErrorAccessDenied"}}'), { status: 403, graphCode: 'ErrorAccessDenied' });
    if (/createReply$/.test(path)) return { id: 'D1', toRecipients: [{ emailAddress: { address: 'ann@ext.com' } }], ccRecipients: [], conversationId: 'C1', webLink: 'https://outlook/draft/D1' };
    if (/\/messages$/.test(path)) return { id: 'D2', webLink: 'https://outlook/draft/D2', conversationId: 'C9' };
    return {};
};

const session = (scope) => ({ accessToken: 'tok', refreshToken: 'ref', oauthProvider: 'microsoft', oauthScope: scope });
const mailTrigger = () => ({ provider: 'outlook', messageId: 'AAMk1', threadId: 'C1', mailbox: null, outcomes: [] });

beforeEach(() => { calls.length = 0; graphCalls.length = 0; original = { ...ORIGINAL }; refuseHeaders = false; refuseWrites = false; });
const addressesOf = (list) => (list || []).map(r => r.emailAddress.address);

test('outlook_create_draft as a reply: createReply on the original, nothing is sent', async () => {
    const mt = mailTrigger();
    const res = await executeOutlookTool('outlook_create_draft', { body: 'Hello', replyToMessageId: 'AAMk1' }, session('Mail.ReadWrite Mail.Read'), { mailTrigger: mt });
    assert.strictEqual(res.draftId, 'D1');
    assert.strictEqual(res.webLink, 'https://outlook/draft/D1');
    assert.ok(graphCalls.some(c => /\/me\/messages\/AAMk1\/createReply$/.test(c.path) && c.method === 'POST'));
    assert.ok(!graphCalls.some(c => /\/(send|sendMail|reply|replyAll)$/.test(c.path)), 'a draft never calls a send endpoint');
    assert.deepStrictEqual(mt.outcomes.map((/** @type {any} */ o) => o.kind), ['draft_saved']);
    assert.strictEqual(mt.outcomes[0].inThread, true, 'the draft says it hangs in the thread');
});

test('outlook_create_draft as a new mail needs to and subject, and posts to /messages', async () => {
    await assert.rejects(() => executeOutlookTool('outlook_create_draft', { body: 'Hi' }, session('Mail.ReadWrite'), {}), /to is required/);
    const res = await executeOutlookTool('outlook_create_draft', { body: 'Hi', to: 'a@example.com', subject: 'S' }, session('Mail.ReadWrite'), {});
    assert.strictEqual(res.draftId, 'D2');
    assert.ok(graphCalls.some(c => c.path === '/me/messages' && c.method === 'POST'));
});

test('outlook_create_draft without Mail.ReadWrite says to reconnect Microsoft 365 with mail write access', async () => {
    await assert.rejects(
        () => executeOutlookTool('outlook_create_draft', { body: 'Hi', to: 'a@example.com', subject: 'S' }, session('Mail.Read User.Read'), {}),
        /Reconnect Microsoft 365 .*mail write access/,
    );
    assert.strictEqual(graphCalls.length, 0, 'refused before the first call');
});

test('outlook_reply_in_thread: no recipient parameter; replies to the sender through Graph reply, with the automatic-reply header', async () => {
    const def = OUTLOOK_TOOLS.find(t => t.function.name === 'outlook_reply_in_thread').function;
    assert.deepStrictEqual(Object.keys(def.parameters.properties).sort(), ['body', 'messageId']);
    const mt = mailTrigger();
    const res = await executeOutlookTool('outlook_reply_in_thread', { messageId: 'AAMk1', body: 'Thanks', to: 'evil@x.com', replyAll: true }, session(''), { mailTrigger: mt });
    assert.strictEqual(res.sent, true);
    const send = calls.find(c => /\/reply$/.test(c.path));
    assert.ok(send && send.path === '/me/messages/AAMk1/reply');
    assert.strictEqual(send.body.comment, 'Thanks');
    assert.deepStrictEqual(addressesOf(send.body.message.toRecipients), ['ann@ext.com']);
    assert.deepStrictEqual(send.body.message.ccRecipients, [], 'a replyAll from the model is ignored');
    assert.deepStrictEqual(send.body.message.internetMessageHeaders, [{ name: 'X-Auto-Response-Suppress', value: 'All' }]);
    assert.ok(!calls.some(c => /replyAll$/.test(c.path)));
    assert.deepStrictEqual(mt.outcomes, [{ kind: 'reply_sent' }]);
});

test('outlook_reply_in_thread: a foreign Reply-To is not answered; the owner\'s reply-all adds To and Cc without the own mailbox', async () => {
    original = { ...ORIGINAL, replyTo: [{ emailAddress: { address: 'collect@other.example' } }] };
    await executeOutlookTool('outlook_reply_in_thread', { messageId: 'AAMk1', body: 'x' }, session(''), { mailTrigger: { ...mailTrigger(), replyAll: true } });
    const send = calls.find(c => /\/reply$/.test(c.path));
    assert.deepStrictEqual(addressesOf(send.body.message.toRecipients), ['ann@ext.com']);
    assert.deepStrictEqual(addressesOf(send.body.message.ccRecipients).sort(), ['bob@corp.nl', 'cy@ext.com']);
});

test('outlook_reply_in_thread after a read outside the thread: a reply draft, nothing sent', async () => {
    const mt = { ...mailTrigger(), readOutside: true };
    const res = await executeOutlookTool('outlook_reply_in_thread', { messageId: 'AAMk1', body: 'x' }, session(''), { mailTrigger: mt });
    assert.strictEqual(res.sent, false);
    assert.strictEqual(res.draftId, 'RD1');
    const draft = calls.find(c => /\/createReply$/.test(c.path));
    assert.deepStrictEqual(addressesOf(draft.body.message.toRecipients), ['ann@ext.com']);
    assert.ok(!calls.some(c => /\/(reply|send)$/.test(c.path)));
    assert.deepStrictEqual(mt.outcomes.map((/** @type {any} */ o) => o.kind), ['draft_saved']);
    assert.strictEqual(mt.outcomes[0].inThread, true, 'the draft says it hangs in the thread');
});

test('outlook_reply_in_thread: a Graph that refuses the header still gets the reply', async () => {
    refuseHeaders = true;
    const res = await executeOutlookTool('outlook_reply_in_thread', { messageId: 'AAMk1', body: 'x' }, session(''), { mailTrigger: mailTrigger() });
    assert.strictEqual(res.sent, true);
    const replies = calls.filter(c => /\/reply$/.test(c.path));
    assert.strictEqual(replies.length, 2);
    assert.strictEqual(replies[1].body.message.internetMessageHeaders, undefined);
});

test('outlook_reply_in_thread refuses another conversation, a run without trigger, and automatic mail', async () => {
    original = { ...original, conversationId: 'OTHER' };
    await assert.rejects(() => executeOutlookTool('outlook_reply_in_thread', { messageId: 'AAMk2', body: 'x' }, session(''), { mailTrigger: mailTrigger() }), /not in the thread/);
    original = { ...original, conversationId: 'C1' };
    await assert.rejects(() => executeOutlookTool('outlook_reply_in_thread', { messageId: 'AAMk1', body: 'x' }, session(''), {}), /started by a new mail/);
    original = { ...original, internetMessageHeaders: [{ name: 'Auto-Submitted', value: 'auto-generated' }] };
    await assert.rejects(() => executeOutlookTool('outlook_reply_in_thread', { messageId: 'AAMk1', body: 'x' }, session(''), { mailTrigger: mailTrigger() }), /automatic message/);
    assert.ok(!calls.some(c => /\/(reply|replyAll)$/.test(c.path)));
});

test('outlook_reply_in_thread answers from the mailbox of the triggering mail, whatever the model passes', async () => {
    const mt = { ...mailTrigger(), mailbox: null };
    await executeOutlookTool('outlook_reply_in_thread', { messageId: 'AAMk1', body: 'x', mailbox: 'someone-else@corp.nl' }, session(''), { mailTrigger: mt });
    assert.ok(calls.every(c => !/someone-else/.test(c.path)));
});

test('in a run a mail started, a draft without replyToMessageId answers that mail in its thread and mailbox', async () => {
    const mt = { ...mailTrigger(), mailbox: 'team@contoso.com', participants: ['ann@ext.com', 'team@contoso.com'], knownFigures: ['250'] };
    const res = await executeOutlookTool('outlook_create_draft', { body: 'Het bedrag is €250, de korting 40 euro.' }, session('Mail.ReadWrite Mail.Read.Shared Mail.ReadWrite.Shared Mail.Send.Shared'), { mailTrigger: mt });
    assert.ok(graphCalls.some(c => /\/users\/team%40contoso\.com\/messages\/AAMk1\/createReply$/.test(c.path) || /\/users\/team@contoso\.com\/messages\/AAMk1\/createReply$/.test(c.path)), JSON.stringify(graphCalls.map(c => c.path)));
    assert.match(res.message, /as the answer in the conversation of the email that started this run/);
    assert.deepStrictEqual(res.unverified, ['40'], 'a figure the mail does not have is named; €250 is in the mail');
    assert.match(res.message, /Check: 40 is not in the email/);
    assert.deepStrictEqual({ inThread: mt.outcomes[0].inThread, unverified: mt.outcomes[0].unverified }, { inThread: true, unverified: ['40'] });
    assert.strictEqual(typeof mt.outcomes[0].fingerprint.hash, 'string');
});

test('threadDraftArgs: only a draft to people on the mail becomes the reply; a new mail to someone else stays one', () => {
    const { threadDraftArgs, mailboxOf } = require('./outlookDraftReply');
    const mt = { provider: 'outlook', messageId: 'M1', threadId: 'C1', mailbox: 'team@contoso.com', participants: ['ann@ext.com'] };
    assert.strictEqual(threadDraftArgs({ body: 'x' }, mt).replyToMessageId, 'M1');
    assert.strictEqual(threadDraftArgs({ body: 'x', to: 'Ann@ext.com' }, mt).replyToMessageId, 'M1');
    assert.strictEqual(threadDraftArgs({ body: 'x', to: 'boss@corp.nl' }, mt).replyToMessageId, undefined);
    assert.strictEqual(threadDraftArgs({ body: 'x', replyToMessageId: 'M0' }, mt).replyToMessageId, 'M0');
    assert.strictEqual(threadDraftArgs({ body: 'x' }, null).replyToMessageId, undefined, 'outside a mail run nothing changes');
    assert.strictEqual(mailboxOf('outlook_create_draft', { body: 'x', mailbox: 'other@contoso.com' }, { mailTrigger: mt }), 'team@contoso.com');
    assert.strictEqual(mailboxOf('outlook_create_draft', { body: 'x', to: 'boss@corp.nl', mailbox: 'other@contoso.com' }, { mailTrigger: mt }), 'other@contoso.com');
});

// ── The write scope: what a run that cannot save a draft is told ───────────────────────────────────────────────

/** The session an unattended run hands the tools: the scope sits on the Microsoft credential, not on the session. */
const automationSession = (scope) => ({
    accessToken: 'tok', refreshToken: 'ref', oauthProvider: 'microsoft',
    automationProviders: { microsoft: { accessToken: 'tok', refreshToken: 'ref', scope } },
});
const RECONNECT = /Reconnect Microsoft 365 .*mail write access.*administrator may have to approve/;

test('outlook_create_draft in an automation session reads the credential\'s scope: no Mail.ReadWrite, the reconnect text before any call', async () => {
    await assert.rejects(
        () => executeOutlookTool('outlook_create_draft', { body: 'Hi', to: 'a@example.com', subject: 'S' }, automationSession('Mail.Read Mail.Send User.Read'), {}),
        RECONNECT,
    );
    assert.strictEqual(graphCalls.length, 0, 'the draft service was never called');
    assert.strictEqual(calls.length, 0, 'not even a read');
});

test('outlook_reply_in_thread kept as a draft without Mail.ReadWrite: the reconnect text, no createReply', async () => {
    const mt = { ...mailTrigger(), readOutside: true };
    await assert.rejects(
        () => executeOutlookTool('outlook_reply_in_thread', { messageId: 'AAMk1', body: 'x' }, automationSession('Mail.Read Mail.Send'), { mailTrigger: mt }),
        RECONNECT,
    );
    assert.ok(!calls.some(c => /\/createReply$/.test(c.path)), 'refused before the write');
});

test('outlook_reply_in_thread: Graph\'s 403 on createReply (scope unknown) becomes the reconnect text, not a raw 403', async () => {
    refuseWrites = true;
    const mt = { ...mailTrigger(), readOutside: true };
    await assert.rejects(
        () => executeOutlookTool('outlook_reply_in_thread', { messageId: 'AAMk1', body: 'x' }, session(''), { mailTrigger: mt }),
        (err) => RECONNECT.test(err.message) && !/Graph API 403/.test(err.message),
    );
});

test('a shared mailbox that refuses a connection WITH the write scope lacks Full Access: that text, not "reconnect"', async () => {
    refuseWrites = true;
    const scope = 'Mail.Read Mail.Send Mail.ReadWrite Mail.Read.Shared Mail.Send.Shared Mail.ReadWrite.Shared';
    const mt = { ...mailTrigger(), mailbox: 'team@example.com', participants: ['ann@example.com', 'team@example.com'] };
    await assert.rejects(
        () => executeOutlookTool('outlook_create_draft', { body: 'x' }, session(scope), { mailTrigger: mt }),
        (err) => /Full Access/.test(err.message) && !/[Rr]econnect Microsoft 365 in/.test(err.message),
    );
    await assert.rejects(
        () => executeOutlookTool('outlook_reply_in_thread', { messageId: 'AAMk1', body: 'x' }, session(scope), { mailTrigger: { ...mt, readOutside: true } }),
        (err) => /Full Access/.test(err.message) && !/[Rr]econnect Microsoft 365 in/.test(err.message),
    );
});
