// @typecheck
'use strict';

/**
 * Latest-match lookups that seed manual runs with a real payload, driven
 * through a fake ctx (no Gmail, no Nextcloud, no DB).
 *
 * Run: node --test automation/triggerBus/latestMatch.test.js
 */
const { test } = require('node:test');
const assert = require('node:assert');
const { fetchLatestGmailMatch, fetchLatestNextcloudMatch } = require('./latestMatch');

test('fetchLatestGmailMatch returns null without an access token', async () => {
    const ctx = { loadSession: async () => ({ automationProviders: {} }) };
    assert.strictEqual(await fetchLatestGmailMatch(ctx, 'u1', { from: 'boss@example.com' }), null);
});

test('fetchLatestGmailMatch pre-filters with q and returns the first candidate the matcher accepts', async () => {
    let listed = null;
    const headers = {
        m1: [{ name: 'From', value: 'Someone <x@example.com>' }, { name: 'Subject', value: 'hello' }],
        m2: [{ name: 'From', value: 'Boss <boss@example.com>' }, { name: 'Subject', value: 'Invoice 42' }],
    };
    const gmail = {
        users: {
            messages: {
                list: async (p) => { listed = p; return { data: { messages: [{ id: 'm1', threadId: 't1' }, { id: 'm2', threadId: 't2' }] } }; },
                get: async ({ id }) => ({ data: { threadId: id === 'm1' ? 't1' : 't2', payload: { headers: headers[id] } } }),
            },
        },
    };
    const ctx = {
        mayReadSource: async () => true,
        loadSession: async () => ({ accessToken: 'tok' }),
        googleClient: () => ({ createGoogleApiClient: async () => gmail }),
        gmailTools: () => ({ extractAttachments: () => [] }),
    };
    const payload = await fetchLatestGmailMatch(ctx, 'u1', { subjectContains: 'invoice' });
    assert.strictEqual(listed.q, 'subject:"invoice"');
    assert.strictEqual(listed.maxResults, 10);
    assert.strictEqual(payload.messageId, 'm2');
    assert.strictEqual(payload.threadId, 't2');
    assert.strictEqual(payload.subject, 'Invoice 42');
});

test('fetchLatestNextcloudMatch returns the newest activity that matches the trigger filter', async () => {
    const activities = [
        { id: 1, type: 'file_created', subject: 'created', objectName: '/Invoices/a.pdf' },
        { id: 4, type: 'file_changed', subject: 'changed', objectName: '/Invoices/wrong.pdf' },
        { id: 3, type: 'file_created', subject: 'created', objectName: '/Other/c.pdf' },
        { id: 2, type: 'file_created', subject: 'created', objectName: '/Invoices/b.pdf' },
    ];
    const ctx = {
        mayReadSource: async () => true,
        loadSession: async () => ({ accessToken: 'tok' }),
        ncScopeGuard: () => ({ guardedNcCall: async (_n, _a, _c, run) => run() }),
        nextcloudActivityTools: () => ({ executeNextcloudActivityTool: async () => ({ activities: activities.slice() }) }),
    };
    const payload = await fetchLatestNextcloudMatch(ctx, 'latest-match-user', 'file.new', { inFolder: '/Invoices/' });
    assert.strictEqual(payload.activityId, 2);
    assert.strictEqual(payload.path, '/Invoices/b.pdf');
});

test('fetchLatestNextcloudMatch returns null without credentials', async () => {
    assert.strictEqual(await fetchLatestNextcloudMatch({ loadSession: async () => null }, 'u2', 'file.new', null), null);
});

test('a different Nextcloud app cannot fall back to the activity feed', async () => {
    let loads = 0;
    const ctx = { loadSession: async () => { loads++; return {}; } };
    for (const event of ['mail.new', 'forms.submitted', 'talk.message.received', 'calendar.event.created']) {
        assert.strictEqual(await fetchLatestNextcloudMatch(ctx, 'u', event, null), null);
    }
    assert.strictEqual(loads, 0);
});

test('revoked or unverifiable access stops sampling before any external read', async () => {
    let reads = 0;
    const ctx = {
        loadSession: async () => ({ accessToken: 'tok' }),
        mayReadSource: async () => false,
        googleClient: () => { reads++; },
        nextcloudActivityTools: () => { reads++; },
    };
    await assert.rejects(fetchLatestGmailMatch(ctx, 'u', null), { status: 403 });
    await assert.rejects(fetchLatestNextcloudMatch(ctx, 'u', 'file.new', null), { status: 403 });
    ctx.mayReadSource = async () => { throw new Error('unavailable'); };
    await assert.rejects(fetchLatestGmailMatch(ctx, 'u', null), { status: 503 });
    assert.strictEqual(reads, 0);
});
