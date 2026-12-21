// @typecheck strict
'use strict';

const { claimQueuedRun, recoverableRuns } = require('../../stores/automationStore/queueRecovery');
const { startCapped } = require('./startCapped.mts');
const { profileOfRun } = require('../automationModel/runProfile.mts');
const log = require('../../telemetry/log');

/** Resume only the never-started child. Do not consume a second admission,
 * manufacture a callback or replay an arbitrary failed action.
 * @param {import('../../stores/automationStore/queueRecovery').QueueClaim} claim */
async function restartQueued(claim) {
    const { run, stepId, headers, decision } = claim;
    const { automationToResume, resumeFromStep } = require('./resume');
    if (stepId && run.parentRunId && decision) {
        return startCapped(onRunCreated => resumeFromStep(run.parentRunId, stepId, {
            decision, queueClaim: claim, continuesJourney: true, onRunCreated,
        }), { respond: 'created', label: 'automation/queued-wait' });
    }
    const profile = profileOfRun(run);
    if (stepId || run.parentRunId || profile.kind !== 'production' || !['webhook', 'app_event', 'incident'].includes(run.triggerKind)) {
        throw new Error('Unsupported queued continuation');
    }
    const automation = await automationToResume(run);
    const { executeAutomation } = require('./execution');
    return startCapped(onRunCreated => executeAutomation(automation, {
        queueClaim: claim, triggerKind: run.triggerKind, triggerPayload: run.triggerPayload,
        triggerHeaders: headers, rootStepId: run.rootStepId, profileOverride: profile,
        startedByUserId: run.startedByUserId, lockedConnectionsMode: run.connectionsMode, onRunCreated,
    }), { respond: 'created', label: 'automation/queued-trigger' });
}

/** @param {number} staleMs */
async function recoverQueuedRuns(staleMs, restart = restartQueued) {
    const candidates = await recoverableRuns(staleMs);
    for (const row of candidates) {
        try {
            const claim = await claimQueuedRun(staleMs, row.id, row.automation_id);
            if (claim) await restart(claim);
        } catch {
            // The refreshed heartbeat backs off retries. One failed read
            // must not prevent cancellations or the remaining reaper passes.
            log.warn(`[AutomationRunner] could not recover queued run ${row.id}`);
        }
    }
}

module.exports = { recoverQueuedRuns, restartQueued };
