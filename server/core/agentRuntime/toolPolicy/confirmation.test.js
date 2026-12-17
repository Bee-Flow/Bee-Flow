// @typecheck
/**
 * A draft is never a send: an unattended run (a schedule or an event, not only a mail-started one) keeps the
 * draft tool of a mailbox whose owner chose "prepare drafts" or "reply in the thread", even when the app's stored
 * confirm is "ask" (forced once the app could send, and kept after switching back). Sends stay gated.
 *
 * Run: cd server && node --require ./testUtils/registerFeatures.js --test core/agentRuntime/toolPolicy/confirmation.test.js
 */

'use strict';

const { test } = require('node:test');
const assert = require('node:assert');
const { confirmForTool } = require('./confirmation');
const { buildToolPolicy, fallbackToolPolicy } = require('./turnPolicy');

const fn = (/** @type {string} */ name) => ({ type: 'function', function: { name, parameters: { type: 'object', properties: {} } } });

for (const [appId, draft, reply, compose] of [
    ['outlook', 'outlook_create_draft', 'outlook_reply_in_thread', 'outlook_compose'],
    ['gmail', 'gmail_create_draft', 'gmail_reply_in_thread', 'gmail_compose'],
]) {
    for (const level of ['draft', 'send_reply']) {
        test(`${appId} ${level}: an unattended schedule run keeps the draft tool, sends stay held back`, () => {
            const tools = { [appId]: { mailAccess: level, confirm: 'ask', actAs: 'viewer' } };
            assert.strictEqual(confirmForTool(draft, tools, { unattended: true }), 'direct');
            assert.strictEqual(confirmForTool(draft, tools), 'ask', 'with a person present the owner\'s "ask" still holds');
            assert.strictEqual(confirmForTool(reply, tools, { unattended: true }), 'ask');
            assert.strictEqual(confirmForTool(compose, tools, { unattended: true }), 'ask');

            const stack = [fn(draft), fn(reply), fn(compose)];
            const policy = buildToolPolicy({ agentConfig: { tools }, tools: stack, unattended: true });
            assert.ok(policy.allowedToolNames.has(draft), `${draft} must survive the unattended drop`);
            assert.ok(policy.droppedForUnattended.includes(compose));
            const fb = fallbackToolPolicy({ agentConfig: { tools }, tools: stack, unattended: true });
            assert.ok(!fb.gatedTools.has(draft), 'the fail-closed fallback reaches the same verdict for the draft');
            assert.ok(fb.gatedTools.has(compose));
        });
    }

    test(`${appId} read (or no preset): the draft tool is not made direct by an unattended run`, () => {
        assert.strictEqual(confirmForTool(draft, { [appId]: { mailAccess: 'read', confirm: 'ask' } }, { unattended: true }), 'ask');
        assert.strictEqual(confirmForTool(draft, { [appId]: { confirm: 'ask' } }, { unattended: true }), 'ask');
    });
}

test('Nextcloud Mail requires a decision for batch and destructive tools even under direct grants', () => {
    for (const suffix of ['folder', 'tag', 'sieve', 'bulk', 'undo']) {
        assert.equal(confirmForTool('nextcloud_mail_' + suffix, { 'nextcloud-mail': { confirm: 'direct' } }), 'ask');
    }
    assert.equal(confirmForTool('nextcloud_mail_stats', {}), 'direct');
});
