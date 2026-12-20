// @typecheck
/**
 * The effects at the end of a run, after its row is terminal on disk
 * (./runFinalize.js decides what that row says): releasing the running
 * marker with a secondary schedule's advancement, the run notifications, and
 * the primary schedule's advancement.
 *
 * Collaborators come in as `deps` (execution.js's RUN_DEPS), as they do for
 * runFinalize.js, so this module stays outside the server's large import
 * cycle (lint:scc-ratchet).
 */

'use strict';

const { triggerWait, capacityWait } = require('./triggerWait.mts');
const holidays = require('../scheduling/holidays');
const { automationRunPath, automationRunStepPath } = require('../../utils/appPaths');
const log = require('../../telemetry/log');
const { bestEffort } = require('../../utils/bestEffort');
const { profileOfRun } = require('../automationModel/runProfile.mts');

/** A manual start, retry or resume must never consume a due schedule. */
function nextSlot(automation, claim) {
    if (!claim.scheduled) return null;
    const { schedule, rootStepId } = claim;
    const cron = schedule ? schedule.cron : automation.scheduleCron;
    const tz = schedule ? schedule.tz : automation.scheduleTz;
    const scheduledFor = schedule ? schedule.scheduledFor : automation.nextRunAt;
    let nextRunAt = null;
    try {
        nextRunAt = holidays.nextScheduledRunAt(cron, tz || 'Europe/Amsterdam', Date.now(), {
            skipHolidays: holidays.scheduleSkipsHolidays(automation.definition, schedule ? rootStepId : null),
        });
    } catch (e) {
        log.warn(`[AutomationRunner] Schedule of ${automation.id} could not advance: ${/** @type {Error} */ (e).message}`);
    }
    return {
        ...(schedule ? { id: schedule.id } : {}),
        scheduledFor, cron, tz, nextRunAt, disable: !schedule && !nextRunAt,
    };
}

/**
 * Every exit after acquisition uses the same atomic write, including a
 * refused trigger or a failed setup. A reaped run cannot overwrite a later
 * run. A paused or republished schedule cannot be moved by an old run.
 */
async function releaseMarker(deps, { automation, claim, runStatus, finishedAt }) {
    capacityWait.released(automation.id);
    if (!claim) return;
    const slot = nextSlot(automation, claim);
    try {
        const applied = await deps.automationStore.releaseAutomation(automation.id, claim.token, {
            lastStatus: runStatus, lastRunAt: finishedAt, slot,
        });
        triggerWait.released(automation.id);
        if (!slot || slot.nextRunAt || applied === false) return;
        log.warn(`[AutomationRunner] Schedule of ${automation.id} has no future run`);
        await deps.notifyRunEvent(automation, 'onError', slot.id ? {
            code: 'automation.notify.schedule_idle',
            title: `⏸️ A schedule went idle: ${automation.title}`,
            message: `The extra schedule "${slot.cron}" has no upcoming run time. Edit that trigger and save to re-arm it. Other triggers still work.`,
        } : {
            code: 'automation.notify.schedule_disabled',
            title: `⏸️ Schedule disabled: ${automation.title}`,
            message: `The schedule "${slot.cron}" has no upcoming run time, so the automation was paused. Edit the schedule and re-activate it.`,
        });
    } catch (e) {
        log.warn(`[AutomationRunner] Could not finish the claim for ${automation.id}: ${/** @type {Error} */ (e).message}`);
    }
}

/**
 * The approval request. With an assignee, the REQUEST goes to them — the owner
 * sees it in the Approvals list and is notified of the outcome instead.
 * Without a row (creation failed), fall back to the run deep-link the
 * Executions view already understands.
 *
 * The policy decides the rest (runNotifications.notifyRunEvent): the bell per
 * approver, e-mail, and on Talk ONE reactable card in the conversation, not
 * one per person who can see it. Every attempt lands in
 * automation_notification_events; the Talk card also in
 * automation_approval_deliveries, which is what routes a 👍 back to this row.
 */
async function notifyApprovalNeeded(deps, { automation, run, runErrorObj, approvalRow }) {
    const { approvalNotificationTargets } = deps.loadApprovalLifecycle();
    const targets = await approvalNotificationTargets(approvalRow, automation);
    const link = targets.link || automationRunStepPath(automation.id, run.id, runErrorObj.stepId);
    await deps.notifyRunEvent(automation, 'onApproval', {
        title: `🛂 Approval needed: ${automation.title}`,
        message: `${runErrorObj.prompt || 'Approval requested'} — open it to approve or reject.`,
        words: {
            title: { id: 'automation_notice.approval_title', vars: { title: automation.title } },
            message: runErrorObj.prompt
                ? { id: 'automation_notice.approval_message', vars: { prompt: runErrorObj.prompt } }
                : { id: 'automation_notice.approval_message_default' },
        },
        link,
        runId: run.id,
        code: 'automation.notify.approval_needed',
        approverIds: targets.userIds,
        approval: approvalRow || null,
    });
}

/**
 * A run paused at an approval: who hears about it follows the run's profile
 * (profileOfRun; a legacy row without one derives the configured seat, so it
 * routes exactly as before).
 *
 *   production   the configured approvers, through the policy (above)
 *   test         the configured approvers NEVER; one "Test:" bell to the
 *                tester (approvalLifecycle.notifyTesterApprovalNeeded)
 *   dry          nobody: the author is watching the canvas
 */
async function notifyApprovalPause(deps, end) {
    const { automation, run, runErrorObj, approvalRow } = end;
    const profile = profileOfRun(run);
    const sandbox = profile.approverSeat.kind === 'tester' || approvalRow?.isTest === true;
    if (sandbox || !profile.notify.approvers) {
        await deps.loadApprovalLifecycle().notifyTesterApprovalNeeded({
            automation, run, stepId: runErrorObj.stepId, prompt: runErrorObj.prompt || '', approval: approvalRow || null,
        });
        return;
    }
    await notifyApprovalNeeded(deps, end);
}

// Operational warning via the configured error channels. Recipients can
// include a room or colleagues, so never copy step labels or payloads.
function partialNotice(automation) {
    return {
        title: `"${automation.title}" skipped one or more steps`,
        message: 'The run reached the end, but some actions did not run. Check the run history.',
        words: {
            title: { id: 'automation_notice.partial_title', vars: { title: automation.title } },
            message: { id: 'automation_notice.partial_message' },
        },
    };
}

function isLiveDelivery(end) {
    return end.effectiveMode === 'live' && !end.testRun && end.triggerKind !== 'dry_run';
}

/**
 * Notifications — error path uses the sanitized message so we never leak
 * upstream API payloads or bearer tokens echoed in error bodies. Each event
 * consults the automation's notification policy (see
 * runNotifications.notifyRunEvent) so success-path noise can be silenced by
 * the user without losing failure / approval alerts.
 */
async function notifyRunEnd(deps, end) {
    const { notifyRunEvent } = deps;
    const { ApprovalRequiredError } = deps.engine;
    const { automation, run, firstRunNeedsConfirm, runStatus, runErrorObj, summary, userSafeError, testRun } = end;
    // The owner is told that a run by somebody else ended, never what it held:
    // a run on its starter's own connections keeps its data to the starter.
    const hidden = run?.connectionsMode === 'caller';
    try {
        if (firstRunNeedsConfirm) {
            await notifyRunEvent(automation, 'onApproval', {
                title: `Confirm first real run of "${automation.title}"`,
                message: `Your automation produced a dry-run preview. Approve to run it live.`,
                link: automationRunPath(automation.id, run.id),
                runId: run.id,
                code: 'automation.notify.first_run_confirm',
            });
        } else if (runStatus === 'success' && isLiveDelivery(end)) {
            // A test run is watched by whoever started it: no notification.
            await notifyRunEvent(automation, 'onSuccess', {
                title: `🤖 ${automation.title}`,
                message: hidden ? '' : summary,
                runId: run.id,
            });
        } else if (runStatus === 'partial' && isLiveDelivery(end)) {
            await notifyRunEvent(automation, 'onError', {
                ...partialNotice(automation), code: 'automation.notify.partial', runId: run.id,
            });
        } else if (runStatus === 'error' && !testRun) {
            await notifyRunEvent(automation, 'onError', {
                title: `⚠️ Automation failed: ${automation.title}`,
                message: hidden ? 'A run started by someone else failed. Only they can see the details.' : (userSafeError || 'Unknown error'),
                runId: run.id,
            });
        } else if (runStatus === 'awaiting_approval' && runErrorObj instanceof ApprovalRequiredError) {
            await notifyApprovalPause(deps, end);
        }
        // No notification for cancelled runs — the user initiated the cancel
        // so they already know. The run history shows the status.
    } catch (err) { bestEffort('core/automationRunner/runFinalizeEffects:notifyRunEnd', err); /* notification failure is non-fatal */ }
    await notifyStarter(deps, end);
}

/**
 * The starter to tell about this run's end, or null: somebody other than the
 * owner, of a real live run that failed or finished after a wait.
 * @returns {string|null}
 */
function starterToTell({ automation, run, firstRunNeedsConfirm, runStatus, effectiveMode, testRun, resumed = false }) {
    const starter = run?.startedByUserId || null;
    if (!starter || starter === automation.userId || firstRunNeedsConfirm || testRun || effectiveMode !== 'live') return null;
    return runStatus === 'partial' || runStatus === 'error' || (runStatus === 'success' && resumed) ? starter : null;
}

/**
 * The colleague who started the run (a Run button on a shared automation, an
 * agent asked on their behalf) hears how it ended too, not only the owner: a
 * failure always, a success only when it finished later than the start (after
 * an approval), since the agent's answer already told them about the rest. No
 * link: the run detail is the owner's screen. Best-effort.
 */
async function notifyStarter(deps, end) {
    const { automation, runStatus, userSafeError } = end;
    const starter = starterToTell(end);
    if (!starter) return;
    const failed = runStatus === 'error';
    const create = deps.createBell || ((n) => require('../../stores/notificationStore').createNotification(n));
    try {
        if (runStatus === 'partial') {
            await create({ userId: starter, category: 'heads_up', ...partialNotice(automation) });
            return;
        }
        await create({
            userId: starter,
            category: failed ? 'heads_up' : 'ai_task',
            title: failed ? `"${automation.title}" did not finish` : `"${automation.title}" is done`,
            message: failed ? (userSafeError || 'The automation stopped before it was done.') : 'The automation you asked for has finished.',
            words: {
                title: { id: failed ? 'automation_notice.did_not_finish' : 'automation_notice.is_done', vars: { title: automation.title } },
                // A reason the run gave stays as it is: it is not ours to translate.
                ...(failed && userSafeError ? {} : { message: { id: failed ? 'automation_notice.stopped_early' : 'automation_notice.has_finished' } }),
            },
        });
    } catch (err) { bestEffort('core/automationRunner/runFinalizeEffects:notifyStarter', err); }
}

module.exports = { releaseMarker, notifyRunEnd };
