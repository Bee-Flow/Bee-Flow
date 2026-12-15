// @typecheck
'use strict';

/**
 * Test kit for the triggerBus/dispatch.js suites: stub automationStore,
 * userStore and the runner in the require cache BEFORE dispatch.js is
 * required, so it loads without booting a DB pool and hands back synthetic
 * subscriptions spanning two different orgs' users.
 *
 *   const { SUBS, dispatchedRuns, storePath } = installDispatchStubs();
 *   const { dispatchEvent } = require('./triggerBus/dispatch');
 *
 * SUBS is the live array getSubscriptionsForProvider answers (tests may splice
 * it); dispatchedRuns collects the automation ids executeAutomation was called
 * with, dispatchedPayloads the trigger payload each run received,
 * subscriptionUpdates every updateSubscription call.
 * @param {string} resolved
 */

function cacheStub(resolved, exports) {
    require.cache[resolved] = /** @type {NodeJS.Module} */ ({ id: resolved, filename: resolved, loaded: true, exports });
}

function installDispatchStubs() {
    const storePath = require.resolve('../stores/automationStore');
    const SUBS = [
        { id: 'sub-orgA', automationId: 'auto-orgA', userId: 'user-orgA', filter: null },
        { id: 'sub-orgB', automationId: 'auto-orgB', userId: 'user-orgB', filter: null },
    ];
    /** @type {{ id: string, patch: Record<string, unknown> }[]} */
    const subscriptionUpdates = [];
    const dispatchedRuns = [];
    /** @type {{ automationId: string, payload: Record<string, unknown> }[]} */
    const dispatchedPayloads = [];
    cacheStub(storePath, {
        commitEventBatch: require('../testUtils/observedPush.mts').observePush((automation, entry) => {
            dispatchedRuns.push(automation.id);
            dispatchedPayloads.push({ automationId: automation.id, payload: entry.triggerPayload });
        }, ({ id }) => {
            subscriptionUpdates.push({ id, patch: { lastPushAt: new Date().toISOString() } });
            return true;
        }),
        getSubscriptionsForProvider: async (_provider, _event, /** @type {{ userId?: string, orgId?: string }} */ scope = {}) => SUBS.filter(s =>
            (!scope.userId || scope.userId === s.userId) && (!scope.orgId || USERS[s.userId]?.organizationId === scope.orgId)),
        getAutomation: async (id) => ({ id, isActive: true, isDraft: false }),
        getSubscription: async (/** @type {string} */ id) => SUBS.find((s) => s.id === id) || null,
        // Recorded, and a new cursor kept on the synthetic row (the mail.new cursor).
        updateSubscription: async (/** @type {string} */ id, /** @type {Record<string, unknown>} */ patch) => {
            subscriptionUpdates.push({ id, patch });
            const sub = /** @type {Record<string, unknown> | undefined} */ (SUBS.find((s) => s.id === id));
            if (sub && typeof patch.lastCursor === 'string') sub.lastCursor = patch.lastCursor;
        },
    });

    /** @type {Record<string, { id: string; organizationId: string; }>} */
    const USERS = {
        'user-orgA': { id: 'user-orgA', organizationId: 'org-A' },
        'user-orgB': { id: 'user-orgB', organizationId: 'org-B' },
    };
    cacheStub(require.resolve('../stores/userStore'), { getUser: async (uid) => USERS[uid] || null });

    require('./triggerBus/dispatch')._setDepsForTests({ readSource: async () => true, wakeWorker: async () => {} });
    return { SUBS, USERS, dispatchedRuns, dispatchedPayloads, subscriptionUpdates, storePath };
}

/** Give other queued consumer work a turn. */
const tick = () => new Promise((resolve) => setImmediate(resolve));

module.exports = { installDispatchStubs, tick };
