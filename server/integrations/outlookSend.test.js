// @typecheck
/**
 * The approval card's "Save as draft" (executeOutlookSaveDraft): a draft is a write to the mailbox (Mail.ReadWrite),
 * which the Microsoft login does not grant. A connection known to lack it gets the reconnect text before any call,
 * and Graph's 403 (scope unknown) is explained the same way instead of arriving raw.
 *
 * Run: cd server && node --require ./testUtils/registerFeatures.js --test integrations/outlookSend.test.js
 */

const test = require('node:test');
const assert = require('node:assert');

const calls = /** @type {string[]} */ ([]);
let refuse = false;
const realFetch = global.fetch;
global.fetch = /** @type {any} */ (async (/** @type {string} */ url) => {
    calls.push(String(url));
    if (refuse) return new Response(JSON.stringify({ error: { code: 'ErrorAccessDenied', message: 'Access is denied.' } }), { status: 403, headers: { 'Content-Type': 'application/json' } });
    return new Response(JSON.stringify({ id: 'D1' }), { status: 201, headers: { 'Content-Type': 'application/json' } });
});
test.after(() => { global.fetch = realFetch; });
test.beforeEach(() => { calls.length = 0; refuse = false; });

const { executeOutlookSaveDraft } = require('./outlookSend');

const draft = { to: 'ann@example.com', subject: 'Offer', body: 'Hello' };
const session = (/** @type {string | undefined} */ scope) => ({ oauthProvider: 'microsoft', accessToken: 'at', oauthScope: scope });
const reconnect = (/** @type {any} */ err) => err.status === 403 && err.code === 'draft_scope_missing'
    && /Reconnect Microsoft 365 .*mail write access/.test(err.message) && !/Graph API/.test(err.message);

test('a connection without Mail.ReadWrite is told to reconnect, before any call', async () => {
    await assert.rejects(() => executeOutlookSaveDraft(draft, session('Mail.Read Mail.Send')), reconnect);
    assert.strictEqual(calls.length, 0);
});

test('Graph\'s 403 on the draft (scope unknown) becomes the same reconnect text', async () => {
    refuse = true;
    await assert.rejects(() => executeOutlookSaveDraft(draft, session(undefined)), reconnect);
});

test('a connection with Mail.ReadWrite saves the draft', async () => {
    const res = await executeOutlookSaveDraft(draft, session('Mail.Read Mail.Send Mail.ReadWrite'));
    assert.strictEqual(res.draftId, 'D1');
    assert.ok(calls[0].endsWith('/me/messages'));
});
