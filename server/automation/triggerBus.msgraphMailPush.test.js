// @typecheck
'use strict';

/**
 * Outlook pushes reach the automation immediately. A later recovery pass
 * must still be able to find a missed delivery. The durable cross-channel
 * receipt is exercised in automationStore.eventDelivery.test.js.
 *
 * Run: node --test automation/triggerBus.msgraphMailPush.test.js
 */
const { test, beforeEach } = require('node:test');
const assert = require('node:assert');

const { installDispatchStubs, tick } = require('./triggerBus.testkit');
const { SUBS, dispatchedRuns, subscriptionUpdates } = installDispatchStubs();

// What boot/featureRegistrations.js does at start-up: the msGraph client the poller asks core for.
require('../integrations/integrationClients');
const triggerBus = require('./triggerBus');
const automationStore = require('../stores/automationStore'); // the testkit's stub

const store = {
    ...automationStore,
    commitEventBatch: require('../testUtils/observedPoll.mts').observePoll(triggerBus.dispatchToSubscription),
    // The due query itself (including the interval) runs in subscriptions.polling.pg.test.js.
    getPollingSubscriptions: async () => SUBS.filter(row => !('lastPolledAt' in row)),
    incrementSubscriptionFailures: async () => ({ consecutiveFailures: 1, errorNotifiedAt: null }),
    resetSubscriptionFailures: async () => {},
};
triggerBus._setDepsForTests({
    mayReadSource: async () => true,
    automationStore: store,
    userStore: () => ({ getUser: async () => ({ provider: 'local' }) }),
    automationAuth: () => ({
        buildUserAuth: async () => ({ accessToken: 'ms-at', refreshToken: 'ms-rt', oauthProvider: 'microsoft', automationProviders: { microsoft: { accessToken: 'ms-at', refreshToken: 'ms-rt', scope: 'Mail.Read' } } }),
        getProviderAuth: async () => null,
    }),
});
test.after(() => triggerBus._setDepsForTests());

const CURSOR = JSON.stringify({ t: '2026-12-03T09:00:00Z', ids: [], m: 'own' });
const INBOX = { value: [{ id: 'M1', receivedDateTime: '2026-12-03T09:05:00Z' }] };
/** @type {string[]} */
let graphUrls = [];
const realFetch = globalThis.fetch;

/** @param {{ externalRef?: string | null, expiresAt?: string | null }} graphSub */
function ownInboxRow(graphSub) {
    return /** @type {any} */ ({
        id: 'sub-orgA', automationId: 'auto-orgA', userId: 'user-orgA', provider: 'msgraph', eventType: 'mail.new',
        mode: 'webhook', filter: null, lastPushAt: null, lastCursor: CURSOR, ...graphSub,
    });
}

beforeEach(() => {
    SUBS.length = 0;
    dispatchedRuns.length = 0;
    subscriptionUpdates.length = 0;
    graphUrls = [];
    globalThis.fetch = /** @type {any} */ (async (/** @type {string} */ url) => {
        graphUrls.push(decodeURIComponent(String(url)));
        return new Response(JSON.stringify(INBOX), { status: 200 });
    });
});
test.afterEach(() => { globalThis.fetch = realFetch; });

/** The notification Graph sends for M1, as the route hands it on. */
const pushM1 = () => triggerBus.dispatchEvent({
    provider: 'msgraph', event: 'mail.new', userId: 'user-orgA',
    payload: { subscriptionId: 'graph-1', changeType: 'created', resource: "Users('x')/Messages('M1')", resourceData: { id: 'M1' }, mailbox: 'me' },
});

test('a recently reconciled live inbox delivers immediately and is not polled again on the next tick', async () => {
    const now = new Date().toISOString();
    SUBS.push({ ...ownInboxRow({ externalRef: 'graph-1', expiresAt: new Date(Date.now() + 30 * 60_000).toISOString() }),
        lastPushAt: now, lastPolledAt: now });
    await pushM1();
    await tick();
    assert.deepStrictEqual(dispatchedRuns, ['auto-orgA'], 'the push runs it');

    await triggerBus.runPollingPass();
    await tick();
    assert.deepStrictEqual(dispatchedRuns, ['auto-orgA'], 'one mail, one run');
    assert.deepStrictEqual(graphUrls, [], 'the inbox is not read while the push delivers');
});

test('a due inbox still finds missed mail during a live Graph subscription and keeps its new cursor', async () => {
    SUBS.push(ownInboxRow({ externalRef: 'graph-1', expiresAt: new Date(Date.now() + 30 * 60_000).toISOString() }));
    await triggerBus.runPollingPass();
    await tick();
    assert.deepStrictEqual(dispatchedRuns, ['auto-orgA']);
    assert.ok(subscriptionUpdates.some(u => typeof u.patch.lastCursor === 'string' && JSON.parse(u.patch.lastCursor).ids[0] === 'M1'));
    await triggerBus.runPollingPass();
    await tick();
    assert.deepStrictEqual(dispatchedRuns, ['auto-orgA']);
});

test('no live subscription (refused, or expired): the polling pass is the path and runs it once', async () => {
    for (const graphSub of [{ externalRef: null, expiresAt: null }, { externalRef: 'graph-1', expiresAt: new Date(Date.now() - 60_000).toISOString() }]) {
        SUBS.length = 0;
        dispatchedRuns.length = 0;
        SUBS.push(ownInboxRow(graphSub));
        await triggerBus.runPollingPass();
        await tick();
        assert.deepStrictEqual(dispatchedRuns, ['auto-orgA'], JSON.stringify(graphSub));
    }
});
