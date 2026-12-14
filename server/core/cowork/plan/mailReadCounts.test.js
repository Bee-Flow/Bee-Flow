// @typecheck strict
'use strict';
/** A digest across three accounts, through the real Mail tools and per-item runner. Only HTTP is simulated. */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { json, run } = require('../../../integrations/nextcloudToolTestHarness');
const { executeNextcloudMailTool } = require('../../../integrations/nextcloudMailTools');
const { execForEachStep } = require('../../automationRunner/execFlow');
const { mailReadCounts } = require('./mailReadCounts.mts');

/** @param {string} url */
function provider(url) {
    const { pathname, searchParams } = new URL(url);
    if (pathname.endsWith('/accounts')) return json(200, [1, 2, 3].map(accountId => ({ accountId, provisioningId: null })));
    if (pathname.endsWith('/mailboxes')) {
        const id = Number(searchParams.get('accountId'));
        return json(200, { mailboxes: [
            { databaseId: id * 10, id: 'SU5CT1g=', name: 'INBOX', specialRole: 0, unread: id === 1 ? 1 : 0 },
            { databaseId: id * 10 + 1, name: 'Sent', specialUse: ['\\Sent'] },
        ] });
    }
    // An initial sync populates the cache. Mail's separate list request supplies the first page.
    if (pathname.endsWith('/sync')) return json(200, { newMessages: [], changedMessages: [] });
    if (pathname.endsWith('/messages')) {
        const box = Number(searchParams.get('mailboxId'));
        assert.equal(searchParams.has('filter'), false);
        assert.ok([10, 20, 30].includes(box));
        return json(200, box === 30 ? [] : [{
            databaseId: box + 100, messageId: '<message@example.test>', dateInt: 1770000000 + box, flags: { seen: box === 20 },
        }]);
    }
    if (pathname.endsWith('/messages/120/body')) return json(200, { databaseId: 120, body: 'Already seen, but the latest message.' });
    throw new Error('Unexpected request');
}

/** @param {string} tool @param {Record<string, number>} args */
const call = (tool, args) => executeNextcloudMailTool(tool, args, 'u1', {});

/** @param {string} tool @param {string} arg @param {{ id: number }[]} items */
async function each(tool, arg, items) {
    const state = { trigger: { output: {} }, steps: { source: { output: { items } } }, vars: {}, secrets: {}, loop: {} };
    const step = { id: 'fetch', type: 'integration_action', tool, forEach: { overRef: 'steps.source.output.items', itemVar: 'row' } };
    /** @param {unknown} _step @param {unknown} _ctx @param {{ loop: { row: { id: number } } }} sub */
    const leaf = async (_step, _ctx, sub) => ({ output: await call(tool, { [arg]: sub.loop.row.id }) });
    const { output } = await execForEachStep(step, {}, state, 'live', leaf);
    return { counts: mailReadCounts(tool, output), results: output.results };
}

async function digest() {
    const accounts = await call('nextcloud_mail_list_accounts', {});
    const boxes = await each('nextcloud_mail_list_mailboxes', 'accountId', accounts.accounts);
    const inboxes = boxes.results.flatMap(r => r.output.mailboxes).filter(m => m.specialRole === 'inbox');
    const search = await each('nextcloud_mail_search', 'mailboxId', inboxes);
    const recent = search.results.flatMap(r => r.output.messages).sort((a, b) => b.dateInt - a.dateInt);
    const read = await each('nextcloud_mail_read', 'messageId', recent.slice(0, 1));
    return { counts: [mailReadCounts('nextcloud_mail_list_accounts', accounts), boxes.counts, search.counts, read.counts], latest: read.results[0].output };
}

test('all configured accounts, including an inbox with no unread mail, contribute to the latest message', async () => {
    const { out, calls } = await run(digest, 'digest', {}, provider);
    const counts = (/** @type {string} */ kind, /** @type {number} */ count, /** @type {number} */ checked) =>
        ({ kind, count, checked, failed: 0, skipped: 0, reauth: 0 });
    assert.deepEqual(out.counts, [counts('accounts', 3, 1), counts('mailboxes', 6, 3), counts('messages', 2, 3), counts('read', 1, 1)]);
    assert.equal(out.latest.id, 120);
    assert.equal(out.latest.body, 'Already seen, but the latest message.');
    assert.equal(calls.length, 11);
});
