// @typecheck strict
'use strict';

/**
 * The sweep behind the form queue (formQueue.js): claim form work whose lease
 * lapsed and turn each row back into a queue item.
 */

const log = require('../telemetry/log');
const { lostToConcurrency, LEASE_MS, MAX_RECOVERIES, RECOVERY_BATCH } = require('./formQueueShared');

/** @typedef {{ limit?: number }} RecoverPendingArgs */
/**
 * @param {{
 *   automationStore: any,
 *   automationForRun: Function,
 *   clearPending: (lease: import('../stores/automationStore/queuedForm.mts').FormLease) => Promise<any>,
 *   makeItem: Function,
 *   push: Function,
 *   isStopping: () => boolean,
 * }} deps
 */
function createFormRecovery({ automationStore, automationForRun, clearPending, makeItem, push, isStopping }) {
    /**
     * Turn a claimed row back into a queue item, or settle it when there is
     * nothing (left) to run. Never runs anything twice: a submission whose run
     * already exists, or a resume whose child already exists, is only cleared.
     * @param {import('./formQueueShared').FormSession} session
     */
    async function itemFromRow(session) {
        const work = session.pendingWork;
        const lease = { sessionId: session.id, claimId: work?.claimId };
        if (!work || (work.kind !== 'submit' && work.kind !== 'resume')) {
            await clearPending(lease);
            return null;
        }
        if ((session.pendingAttempts || 0) > MAX_RECOVERIES) {
            log.warn(`[automation/form] gave up on queued form work for automation ${session.automationId} after ${MAX_RECOVERIES} recoveries`);
            await clearPending(lease);
            return null;
        }
        // The same gate a visitor meets (loadForm): a form that is closed or gone
        // runs nothing. A test link's work runs the working copy whether or not
        // the automation is live, as its page was served (formPublic/access.js).
        const test = work.isTest === true || session.isTest === true;
        const stored = await automationStore.getAutomation(session.automationId);
        if (!stored || (work.ownerId && stored.userId !== work.ownerId) || (!test && (!stored.isActive || stored.isDraft))) {
            await clearPending(lease);
            return null;
        }
        const automation = automationForRun(stored, test ? { mode: 'live', isTest: true } : { mode: 'live' });

        if (work.kind === 'submit') {
            // A fresh submission may only use the version the visitor saw.
            // Resumes, in contrast, already carry their original definition.
            if (work.version != null && automation.version !== work.version) {
                await clearPending(lease);
                return null;
            }
            // The run already exists (the pod died after creating it): done.
            if (session.runId) {
                const run = await automationStore.getRun(session.runId);
                if (run && !lostToConcurrency(run)) { await clearPending(lease); return null; }
            }
        } else {
            // The child already exists, or the parent is no longer waiting for
            // this answer (expired, cancelled, continued elsewhere): done.
            if (session.runId !== work.parentRunId) { await clearPending(lease); return null; }
            const parent = await automationStore.getRun(work.parentRunId);
            if (!parent || parent.status !== 'awaiting_form') { await clearPending(lease); return null; }
        }
        return makeItem(automation, session, work);
    }

    /**
     * Claim form work whose lease lapsed and queue it on this pod. Called from the
     * runner's reaper tick and once shortly after boot. Returns how many units
     * were queued.
     * @param {RecoverPendingArgs} [param0]
     */
    async function recoverPending({ limit = RECOVERY_BATCH } = {}) {
        if (isStopping()) return 0;
        const rows = await automationStore.claimStaleFormSessionWork(limit, LEASE_MS);
        let queued = 0;
        for (const session of rows) {
            try {
                const item = await itemFromRow(session);
                if (!item) continue;
                push(item);
                queued += 1;
            } catch (e) {
                // Left leased: it lapses again and the next sweep retries it.
                log.warn('[automation/form] could not recover queued form work:', /** @type {Error} */ (e).message);
            }
        }
        if (queued) log.info(`[automation/form] recovered ${queued} queued form submission(s)`);
        return queued;
    }

    return { recoverPending };
}

module.exports = { createFormRecovery };
