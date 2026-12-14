// @typecheck
'use strict';

/**
 * The units of form work behind the queue (formQueue.js): what a first
 * submission and a resume actually run. Built from (automation, session, work)
 * and nothing else, so the call a recovered row makes is exactly the call the
 * original request would have made.
 */

const { answersRefOf, runKindOf, stopAfterOf } = require('./formQueueShared');
const { bestEffort } = require('../utils/bestEffort');

/**
 * @param {{ automationStore: any, runner: () => any, formAnswers: () => any }} deps
 */
function createFormWork({ automationStore, runner, formAnswers }) {
    // ── The work itself ───────────────────────────────────
    //
    // Built from (automation, session, work) and nothing else, so the call a
    // recovered row makes is exactly the call the original request would have
    // made. `work` is what sits in pending_work:
    //
    //   { kind: 'submit', payload, submitterId, publicForm, isTest?, origin?, mode?, untilStepId? }
    //   { kind: 'resume', parentRunId, stepId, values, submitterId, isTest? }
    // isTest / origin / mode (automation/formSubmission.mts) become the runner's
    // options through runKindOf; a resume keeps the profile its run started with.

    /**
     * A first submission: start the automation with the visitor's answers.
     * `hooks.onRunCreated` also hears of the run the moment it exists (the
     * builder's form test answers with its id, automation/formSubmission.mts).
     * @param {import('./formQueueShared').FormAutomation} automation
     * @param {import('./formQueueShared').FormSession} session
     * @param {import('./formQueueShared').FormWork} work
     * @param {{ startRequestId?: string, onRunCreated?: ((run: import('./formQueueShared').FormRun) => void) | null }} [hooks]
     */
    function submitThunk(automation, session, work, hooks = {}) {
        const answers = answersRefOf(session);
        const submitterId = work.submitterId || null;
        return () => runner().executeAutomation(automation, {
            triggerKind: 'form',
            triggerPayload: { ...(work.payload || {}) },
            triggerHeaders: session.triggerHeaders,
            // Who started it, what kind of run it is, and the step a builder
            // test of one step ends after (formQueueShared runKindOf, stopAfterOf).
            ...runKindOf(work), ...stopAfterOf(work),
            startRequestId: hooks.startRequestId,
            formLease: work.claimId ? { sessionId: session.id, claimId: work.claimId } : null,
            rootStepId: session.rootStepId || null,
            // Point the session at the run the MOMENT it exists, not when it
            // returns. executeAutomation resolves only once the automation has
            // paused or finished, so waiting for it left session.runId null for
            // the whole first stretch — and the poll has nothing to report
            // progress from without a run to read.
            onRunCreated: async (/** @type {import('./formQueueShared').FormRun} */ r) => {
                if (hooks.onRunCreated) hooks.onRunCreated(r);
                if (!work.claimId) await automationStore.attachFormSessionRun(session.id, r.id);
                // FRM-08: who submitted, on the run — and the run, on the row.
                if (submitterId) await automationStore.updateRun(r.id, { submittedByUserId: submitterId }).catch((e) => bestEffort('automation/formQueueWork:onRunCreated', e));
                if (answers) await formAnswers().attachRun({ automation, datatableId: answers.datatableId, rowId: answers.rowId, run: r });
            },
            // No more pages to answer: the journey is complete (an error is
            // "complete" too — nothing further will be asked).
            onRunFinished: answers
                ? (/** @type {import('./formQueueShared').FormRun} */ r, /** @type {{ status: string }} */ { status }) => ((status === 'success' || status === 'error')
                    ? formAnswers().markCompleted({ automation, datatableId: answers.datatableId, rowId: answers.rowId })
                    : null)
                : null,
        });
    }

    /**
     * Only a successful handoff consumes the page and attaches its child.
     * The visitor's poll follows the pending reservation in the meantime.
     * @param {import('./formQueueShared').FormAutomation} automation
     * @param {import('./formQueueShared').FormSession} session
     * @param {import('./formQueueShared').FormWork} work
     */
    function resumeThunk(automation, session, work) {
        const answers = answersRefOf(session);
        const { submitterId, parentRunId, stepId } = work;
        return () => runner().resumeFromStep(parentRunId, stepId, {
            decision: { ...work.values },
            rootStepId: session.rootStepId,
            triggerHeaders: session.triggerHeaders,
            claimFormPage: true,
            formLease: { sessionId: session.id, claimId: work.claimId },
            onRunCreated: async (/** @type {import('./formQueueShared').FormRun} */ r) => {
                if (submitterId) await automationStore.updateRun(r.id, { submittedByUserId: submitterId }).catch((e) => bestEffort('automation/formQueueWork:onRunCreated#2', e));
                // A competing answer must never overwrite the accepted one.
                if (answers) await formAnswers().recordPageAnswers({ automation, ...answers, pageStepId: stepId, values: work.values });
            },
            onRunFinished: answers
                ? (/** @type {import('./formQueueShared').FormRun} */ r, /** @type {{ status: string }} */ { status }) => ((status === 'success' || status === 'error')
                    ? formAnswers().markCompleted({ automation, ...answers })
                    : null)
                : null,
        });
    }

    /**
     * @param {import('./formQueueShared').FormAutomation} automation
     * @param {import('./formQueueShared').FormSession} session
     * @param {import('./formQueueShared').FormWork} work
     * @returns {import('./formQueueShared').FormQueueItem}
     */
    function makeItem(automation, session, work) {
        const thunk = work.kind === 'resume' ? resumeThunk(automation, session, work) : submitThunk(automation, session, work);
        const lease = { sessionId: session.id, claimId: work.claimId };
        return { automationId: automation.id, sessionId: session.id, lease, kind: work.kind, thunk };
    }

    return { makeItem, submitThunk };
}

module.exports = { createFormWork };
