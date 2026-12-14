// @typecheck strict
'use strict';

/**
 * The leases behind the form queue (formQueue.js). The pod that accepted form
 * work holds a lease on its session row and renews it while the work waits in
 * the in-memory FIFO; only a dead (or wedged) pod lets it lapse.
 */

const log = require('../telemetry/log');
const { LEASE_MS, LEASE_RENEW_MS } = require('./formQueueShared');

/**
 * @param {{ automationStore: any, queues: Map<string, { items: import('./formQueueShared').FormQueueItem[], current: import('./formQueueShared').FormQueueItem | null }> }} deps
 */
function createFormLeases({ automationStore, queues }) {
    /** @type {ReturnType<typeof setInterval> | null} */
    let renewTimer = null;

    function heldLeases() {
        /** @type {import('../stores/automationStore/queuedForm.mts').FormLease[]} */
        const ids = [];
        for (const q of queues.values()) {
            if (q.current) ids.push(q.current.lease);
            for (const it of q.items) ids.push(it.lease);
        }
        return ids;
    }

    function ensureRenewal() {
        if (renewTimer) return;
        renewTimer = setInterval(() => {
            const ids = heldLeases();
            if (!ids.length) { clearInterval(renewTimer ?? undefined); renewTimer = null; return; }
            automationStore.renewFormSessionLeases(ids, LEASE_MS)
                .catch(/** @param {Error} e */ e => log.warn('[automation/form] lease renewal failed:', e.message));
        }, LEASE_RENEW_MS);
        renewTimer.unref?.();
    }

    /** @param {import('../stores/automationStore/queuedForm.mts').FormLease} lease */
    const clearPending = ({ sessionId, claimId }) => automationStore.clearFormSessionPending(sessionId, claimId)
        .catch(/** @param {Error} e */ e => log.warn('[automation/form] could not clear finished form work:', e.message));

    /**
     * The work did not produce a run. A first submission goes back to the sweep
     * (after `delayMs`), so a collision or a crash does not cost the visitor their
     * answers. Releasing a failed resume makes its waiting page visible again.
     * @param {import('./formQueueShared').FormQueueItem} item
     * @param {number} delayMs
     */
    async function settleUnfinished(item, delayMs) {
        if (item.kind === 'resume') return clearPending(item.lease);
        return automationStore.releaseFormSessionLeases([item.lease], delayMs)
            .catch(/** @param {Error} e */ e => log.warn('[automation/form] could not hand form work back:', e.message));
    }

    function stopRenewal() {
        if (renewTimer) { clearInterval(renewTimer); renewTimer = null; }
    }

    return { ensureRenewal, stopRenewal, clearPending, settleUnfinished };
}

module.exports = { createFormLeases };
